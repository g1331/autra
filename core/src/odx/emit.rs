//! Deterministic ISO 22901-1 (ODX 2.2.0) `.odx-d` XML emitter.

use super::extract::{
    OdxCompuMethod, OdxDid, OdxDidSignal, OdxDtc, OdxModel, OdxRoutine, OdxRoutineSignal,
    OdxSecurityLevel, OdxUnit,
};
use super::{ODX_MODEL_VERSION, OdxSummary};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

const STANDARD_UDS_NRCS: &[u8] = &[
    0x11, // serviceNotSupported
    0x12, // subFunctionNotSupported
    0x13, // incorrectMessageLengthOrInvalidFormat
    0x22, // conditionsNotCorrect
    0x24, // requestSequenceError
    0x31, // requestOutOfRange
    0x33, // securityAccessDenied
    0x35, // invalidKey
    0x36, // exceededNumberOfAttempts
    0x37, // requiredTimeDelayNotExpired
    0x78, // requestCorrectlyReceived-ResponsePending
    0x7e, // subFunctionNotSupportedInActiveSession
    0x7f, // serviceNotSupportedInActiveSession
];

struct IdRegistry {
    used: BTreeSet<String>,
}

impl IdRegistry {
    fn new() -> Self {
        Self {
            used: BTreeSet::new(),
        }
    }

    fn alloc(&mut self, prefix: &str, stem: &str) -> String {
        let clean_stem = sanitize_short_name(stem);
        let base = format!("{prefix}_{clean_stem}");
        if self.used.insert(base.clone()) {
            return base;
        }
        let mut suffix = 2u32;
        loop {
            let candidate = format!("{base}_{suffix}");
            if self.used.insert(candidate.clone()) {
                return candidate;
            }
            suffix = suffix.saturating_add(1);
        }
    }
}

#[derive(Clone)]
struct UnitEntry {
    id: String,
    unit: OdxUnit,
}

#[derive(Clone)]
struct DopEntry {
    id: String,
    short_name: String,
    long_name: Option<String>,
    bit_length: u32,
    diag_base_type: &'static str,
    highlow_byte_order: bool,
    phys_base_type: &'static str,
    display_radix: Option<&'static str>,
    compu: OdxCompuMethod,
    unit_id: Option<String>,
    phys_min: Option<String>,
    phys_max: Option<String>,
}

#[derive(Clone)]
enum ParamKind {
    CodedConst { bit_length: u32, coded_value: u64 },
    Value { dop_id: String },
    NrcConst { nrcs: &'static [u8] },
}

#[derive(Clone)]
struct ParamSpec {
    short_name: String,
    long_name: Option<String>,
    byte_position: Option<u32>,
    kind: ParamKind,
}

#[derive(Clone)]
struct MessageSpec {
    id: String,
    short_name: String,
    long_name: Option<String>,
    params: Vec<ParamSpec>,
}

#[derive(Clone)]
struct ServiceSpec {
    id: String,
    short_name: String,
    long_name: String,
    semantic: &'static str,
    addressing: &'static str,
    funct_class_id: String,
    precondition_state_ids: Vec<String>,
    state_transition_ids: Vec<String>,
    request_id: String,
    pos_response_id: String,
    neg_response_id: String,
    pos_response_suppressable_param: Option<&'static str>,
    sdgs: Vec<(String, String)>,
}

#[derive(Clone)]
struct StateItem {
    id: String,
    short_name: String,
    long_name: String,
}

#[derive(Clone)]
struct TransitionItem {
    id: String,
    short_name: String,
    source: String,
    target: String,
}

#[derive(Clone)]
struct StateChartSpec {
    id: String,
    short_name: String,
    semantic: &'static str,
    start_state: String,
    states: Vec<StateItem>,
    transitions: Vec<TransitionItem>,
}

#[derive(Clone)]
struct EnvDataSpec {
    id: String,
    short_name: String,
    long_name: String,
    dtc_code: u32,
    record_numbers: Vec<u8>,
    params: Vec<ParamSpec>,
}

struct DidSignalDop {
    name: String,
    offset: u16,
    byte_length: u32,
    dop_id: String,
}

struct Emitter {
    ids: IdRegistry,
    units: Vec<UnitEntry>,
    unit_by_key: BTreeMap<String, String>,
    dops: Vec<DopEntry>,
    requests: Vec<MessageSpec>,
    pos_responses: Vec<MessageSpec>,
    neg_responses: Vec<MessageSpec>,
    services: Vec<ServiceSpec>,
    funct_classes: Vec<(String, String)>,
    funct_class_by_name: BTreeMap<String, String>,
    session_state_ids: BTreeMap<u8, String>,
    session_transition_ids: BTreeMap<u8, Vec<String>>,
    security_state_ids: BTreeMap<u8, String>,
    security_transition_ids: BTreeMap<u8, String>,
    state_charts: Vec<StateChartSpec>,
    dtc_dop_id: Option<String>,
    dtc_list_struct_id: Option<String>,
    dtc_list_field_id: Option<String>,
    env_data_desc_id: Option<String>,
    env_datas: Vec<EnvDataSpec>,
    did_signal_dops: BTreeMap<u16, Vec<DidSignalDop>>,
    shared_neg_resp_id: String,
    dop_uint8_id: String,
    dop_uint16_id: String,
    dop_uint24_id: String,
    dop_p2_id: String,
    dop_p2_star_id: String,
}

impl Emitter {
    fn new(model: &OdxModel) -> Self {
        let mut ids = IdRegistry::new();
        let dop_uint8_id = ids.alloc("DOP", "UInt8");
        let dop_uint16_id = ids.alloc("DOP", "UInt16");
        let dop_uint24_id = ids.alloc("DOP", "UInt24");
        let dop_p2_id = ids.alloc("DOP", "P2ServerMax");
        let dop_p2_star_id = ids.alloc("DOP", "P2StarServerMax");
        let shared_neg_resp_id = ids.alloc("NR", "GeneralNegativeResponse");

        let mut emitter = Self {
            ids,
            units: Vec::new(),
            unit_by_key: BTreeMap::new(),
            dops: Vec::new(),
            requests: Vec::new(),
            pos_responses: Vec::new(),
            neg_responses: Vec::new(),
            services: Vec::new(),
            funct_classes: Vec::new(),
            funct_class_by_name: BTreeMap::new(),
            session_state_ids: BTreeMap::new(),
            session_transition_ids: BTreeMap::new(),
            security_state_ids: BTreeMap::new(),
            security_transition_ids: BTreeMap::new(),
            state_charts: Vec::new(),
            dtc_dop_id: None,
            dtc_list_struct_id: None,
            dtc_list_field_id: None,
            env_data_desc_id: None,
            env_datas: Vec::new(),
            did_signal_dops: BTreeMap::new(),
            shared_neg_resp_id,
            dop_uint8_id,
            dop_uint16_id,
            dop_uint24_id,
            dop_p2_id,
            dop_p2_star_id,
        };

        emitter.init_base_dops(model);
        emitter.init_state_charts(model);
        emitter.init_neg_response();
        emitter
    }

    fn ensure_unit(&mut self, unit: &OdxUnit) -> String {
        let key = format!("{}::{}", unit.short_name, unit.display_name);
        if let Some(existing) = self.unit_by_key.get(&key) {
            return existing.clone();
        }
        let id = self.ids.alloc("UNIT", &unit.short_name);
        self.unit_by_key.insert(key, id.clone());
        self.units.push(UnitEntry {
            id: id.clone(),
            unit: unit.clone(),
        });
        id
    }

    fn ensure_funct_class(&mut self, name: &str) -> String {
        if let Some(existing) = self.funct_class_by_name.get(name) {
            return existing.clone();
        }
        let id = self.ids.alloc("FC", name);
        self.funct_class_by_name.insert(name.to_owned(), id.clone());
        self.funct_classes.push((id.clone(), name.to_owned()));
        id
    }

    fn init_base_dops(&mut self, model: &OdxModel) {
        self.dops.push(DopEntry {
            id: self.dop_uint8_id.clone(),
            short_name: "UInt8".to_owned(),
            long_name: Some("Unsigned 8-bit integer".to_owned()),
            bit_length: 8,
            diag_base_type: "A_UINT32",
            highlow_byte_order: true,
            phys_base_type: "A_UINT32",
            display_radix: Some("HEX"),
            compu: OdxCompuMethod::identical(),
            unit_id: None,
            phys_min: None,
            phys_max: None,
        });
        self.dops.push(DopEntry {
            id: self.dop_uint16_id.clone(),
            short_name: "UInt16".to_owned(),
            long_name: Some("Unsigned 16-bit integer".to_owned()),
            bit_length: 16,
            diag_base_type: "A_UINT32",
            highlow_byte_order: true,
            phys_base_type: "A_UINT32",
            display_radix: Some("DEC"),
            compu: OdxCompuMethod::identical(),
            unit_id: None,
            phys_min: None,
            phys_max: None,
        });
        self.dops.push(DopEntry {
            id: self.dop_uint24_id.clone(),
            short_name: "UInt24".to_owned(),
            long_name: Some("Unsigned 24-bit integer".to_owned()),
            bit_length: 24,
            diag_base_type: "A_UINT32",
            highlow_byte_order: true,
            phys_base_type: "A_UINT32",
            display_radix: Some("HEX"),
            compu: OdxCompuMethod::identical(),
            unit_id: None,
            phys_min: None,
            phys_max: None,
        });

        if !model.sessions.is_empty() {
            let ms_unit = self.ensure_unit(&OdxUnit {
                short_name: "Millisecond".to_owned(),
                display_name: "ms".to_owned(),
                factor_si_to_unit: Some("0.001".to_owned()),
                offset_si_to_unit: Some("0".to_owned()),
            });
            self.dops.push(DopEntry {
                id: self.dop_p2_id.clone(),
                short_name: "P2ServerMax".to_owned(),
                long_name: Some("P2Server_max timing parameter".to_owned()),
                bit_length: 16,
                diag_base_type: "A_UINT32",
                highlow_byte_order: true,
                phys_base_type: "A_UINT32",
                display_radix: Some("DEC"),
                compu: OdxCompuMethod::identical(),
                unit_id: Some(ms_unit.clone()),
                phys_min: Some("0".to_owned()),
                phys_max: Some("65535".to_owned()),
            });
            self.dops.push(DopEntry {
                id: self.dop_p2_star_id.clone(),
                short_name: "P2StarServerMax".to_owned(),
                long_name: Some("P2*Server_max timing parameter (10 ms resolution)".to_owned()),
                bit_length: 16,
                diag_base_type: "A_UINT32",
                highlow_byte_order: true,
                phys_base_type: "A_UINT32",
                display_radix: Some("DEC"),
                compu: OdxCompuMethod {
                    short_name: "CM_P2Star_10ms".to_owned(),
                    category: "LINEAR".to_owned(),
                    scales: vec![super::extract::OdxCompuScale {
                        short_label: Some("TenMsResolution".to_owned()),
                        lower_limit: Some("0".to_owned()),
                        upper_limit: Some("65535".to_owned()),
                        numerator: vec!["0".to_owned(), "10".to_owned()],
                        denominator: vec!["1".to_owned()],
                        const_text: None,
                    }],
                },
                unit_id: Some(ms_unit),
                phys_min: Some("0".to_owned()),
                phys_max: Some("655350".to_owned()),
            });
        }
    }

    fn init_state_charts(&mut self, model: &OdxModel) {
        if !model.sessions.is_empty() {
            let mut states = Vec::new();
            let mut name_by_level = BTreeMap::new();
            for s in &model.sessions {
                let sname = sanitize_short_name(&s.short_name);
                let sid = self.ids.alloc("ST_SES", &sname);
                self.session_state_ids.insert(s.level, sid.clone());
                name_by_level.insert(s.level, sname.clone());
                states.push(StateItem {
                    id: sid,
                    short_name: sname,
                    long_name: format!("{} (0x{:02X})", s.short_name, s.level),
                });
            }
            let start_state = name_by_level
                .get(&1)
                .cloned()
                .unwrap_or_else(|| states[0].short_name.clone());
            let mut transitions = Vec::new();
            for target in &model.sessions {
                let target_name = &name_by_level[&target.level];
                let mut target_trans = Vec::new();
                for source in &model.sessions {
                    let source_name = &name_by_level[&source.level];
                    let tname = sanitize_short_name(&format!("{source_name}_to_{target_name}"));
                    let tid = self.ids.alloc("TR_SES", &tname);
                    target_trans.push(tid.clone());
                    transitions.push(TransitionItem {
                        id: tid,
                        short_name: tname,
                        source: source_name.clone(),
                        target: target_name.clone(),
                    });
                }
                self.session_transition_ids
                    .insert(target.level, target_trans);
            }
            let chart_id = self.ids.alloc("SC", "DiagnosticSession");
            self.state_charts.push(StateChartSpec {
                id: chart_id,
                short_name: "DiagnosticSession".to_owned(),
                semantic: "SESSION",
                start_state,
                states,
                transitions,
            });
        }

        if !model.security_levels.is_empty() {
            let locked_name = "Locked".to_owned();
            let locked_id = self.ids.alloc("ST_SEC", &locked_name);
            let mut states = vec![StateItem {
                id: locked_id,
                short_name: locked_name.clone(),
                long_name: "Security Locked".to_owned(),
            }];
            let mut transitions = Vec::new();
            for sec in &model.security_levels {
                let sname = sanitize_short_name(&format!("Level{}_{}", sec.level, sec.short_name));
                let sid = self.ids.alloc("ST_SEC", &sname);
                self.security_state_ids.insert(sec.level, sid.clone());
                states.push(StateItem {
                    id: sid,
                    short_name: sname.clone(),
                    long_name: format!("Security Level {} ({})", sec.level, sec.short_name),
                });
                let tname = sanitize_short_name(&format!("Unlock_Level{}", sec.level));
                let tid = self.ids.alloc("TR_SEC", &tname);
                self.security_transition_ids.insert(sec.level, tid.clone());
                transitions.push(TransitionItem {
                    id: tid,
                    short_name: tname,
                    source: locked_name.clone(),
                    target: sname,
                });
            }
            let chart_id = self.ids.alloc("SC", "SecurityAccess");
            self.state_charts.push(StateChartSpec {
                id: chart_id,
                short_name: "SecurityAccess".to_owned(),
                semantic: "SECURITY",
                start_state: locked_name,
                states,
                transitions,
            });
        }
    }

    fn init_neg_response(&mut self) {
        self.neg_responses.push(MessageSpec {
            id: self.shared_neg_resp_id.clone(),
            short_name: "GeneralNegativeResponse".to_owned(),
            long_name: Some("ISO 14229-1 Negative Response (0x7F)".to_owned()),
            params: vec![
                ParamSpec {
                    short_name: "SID_NR".to_owned(),
                    long_name: Some("Negative Response SID (0x7F)".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x7f,
                    },
                },
                ParamSpec {
                    short_name: "RQ_SID".to_owned(),
                    long_name: Some("Rejected Request Service Identifier".to_owned()),
                    byte_position: Some(1),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
                ParamSpec {
                    short_name: "NRC".to_owned(),
                    long_name: Some("Negative Response Code".to_owned()),
                    byte_position: Some(2),
                    kind: ParamKind::NrcConst {
                        nrcs: STANDARD_UDS_NRCS,
                    },
                },
            ],
        });
    }

    fn preconditions(&self, sessions: &[u8], security: &[u8]) -> Vec<String> {
        let mut refs = Vec::new();
        for s in sessions {
            if let Some(id) = self.session_state_ids.get(s) {
                refs.push(id.clone());
            }
        }
        for sec in security {
            if let Some(id) = self.security_state_ids.get(sec) {
                refs.push(id.clone());
            }
        }
        refs
    }

    fn add_bytefield_dop(&mut self, stem: &str, long_name: String, byte_length: u16) -> String {
        let id = self.ids.alloc("DOP", stem);
        let short_name = sanitize_short_name(stem);
        self.dops.push(DopEntry {
            id: id.clone(),
            short_name,
            long_name: Some(long_name),
            bit_length: u32::from(byte_length.max(1)).saturating_mul(8),
            diag_base_type: "A_BYTEFIELD",
            highlow_byte_order: true,
            phys_base_type: "A_BYTEFIELD",
            display_radix: None,
            compu: OdxCompuMethod::identical(),
            unit_id: None,
            phys_min: None,
            phys_max: None,
        });
        id
    }

    fn add_did_signal_dop(&mut self, did: &OdxDid, sig: &OdxDidSignal) -> (String, u32) {
        let stem = format!("DID_{:04X}_{}", did.id, sig.short_name);
        let id = self.ids.alloc("DOP", &stem);
        let short_name = sanitize_short_name(&stem);
        let unit_id = sig.unit.as_ref().map(|u| self.ensure_unit(u));
        let (diag_base_type, phys_base_type, display_radix) =
            classify_odx_types(&sig.data_type, sig.byte_length, &sig.compu);
        let highlow_byte_order = sig.endianness != "LITTLE_ENDIAN";
        let bit_length = if diag_base_type == "A_BYTEFIELD" {
            u32::from(sig.byte_length.max(1)).saturating_mul(8)
        } else {
            u32::from(sig.bit_length.max(8))
        };
        self.dops.push(DopEntry {
            id: id.clone(),
            short_name,
            long_name: Some(format!(
                "0x{:04X} {} / {}",
                did.id, did.short_name, sig.short_name
            )),
            bit_length,
            diag_base_type,
            highlow_byte_order,
            phys_base_type,
            display_radix,
            compu: sig.compu.clone(),
            unit_id,
            phys_min: sig.phys_min.clone(),
            phys_max: sig.phys_max.clone(),
        });
        (id, bit_length.div_ceil(8))
    }

    fn build_all(&mut self, model: &OdxModel) {
        let has_functional = !model.transport.func_req_can_ids.is_empty();
        let func_or_phys = if has_functional {
            "FUNCTIONAL-OR-PHYSICAL"
        } else {
            "PHYSICAL"
        };

        // 1. Sessions (0x10)
        if !model.sessions.is_empty()
            && (model.services.is_empty() || model.services.contains_key(&0x10))
        {
            self.build_session_services(model, func_or_phys);
        }

        // 2. DIDs (0x22 Read / 0x2E Write)
        self.build_did_services(model);

        // 3. Security Access (0x27)
        if !model.security_levels.is_empty()
            && (model.services.is_empty() || model.services.contains_key(&0x27))
        {
            self.build_security_services(model);
        }

        // 4. Routine Control (0x31)
        if !model.routines.is_empty()
            && (model.services.is_empty() || model.services.contains_key(&0x31))
        {
            self.build_routine_services(model);
        }

        // 5. Dem DTCs, Freeze Frames, 0x19 ReadDTCInformation, 0x14 ClearDTC
        self.build_dem_and_dtc_services(model, func_or_phys);

        // 6. Other enabled services (0x3E, 0x85, 0x28, 0x11)
        self.build_auxiliary_services(model, func_or_phys);
    }

    fn build_session_services(&mut self, model: &OdxModel, addressing: &'static str) {
        let fc_id = self.ensure_funct_class("Session");
        let svc_entry = model.services.get(&0x10);
        for session in &model.sessions {
            let sub_entry = svc_entry.and_then(|s| s.subfunctions.get(&session.level));
            let pre_sessions = sub_entry
                .filter(|sub| !sub.sessions.is_empty())
                .map(|sub| sub.sessions.as_slice())
                .or_else(|| svc_entry.map(|s| s.sessions.as_slice()))
                .unwrap_or(&[]);
            let pre_security = sub_entry
                .filter(|sub| !sub.security.is_empty())
                .map(|sub| sub.security.as_slice())
                .or_else(|| svc_entry.map(|s| s.security.as_slice()))
                .unwrap_or(&[]);

            let stem = format!("DiagnosticSessionControl_{}", session.short_name);
            let req_id = self.ids.alloc("RQ", &stem);
            let pr_id = self.ids.alloc("PR", &stem);
            let svc_id = self.ids.alloc("DS", &stem);

            self.requests.push(MessageSpec {
                id: req_id.clone(),
                short_name: sanitize_short_name(&format!("RQ_{stem}")),
                long_name: Some(format!(
                    "DiagnosticSessionControl 0x10 Request ({})",
                    session.short_name
                )),
                params: vec![
                    ParamSpec {
                        short_name: "SID_RQ".to_owned(),
                        long_name: Some("Service ID 0x10".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x10,
                        },
                    },
                    ParamSpec {
                        short_name: "DiagnosticSessionType".to_owned(),
                        long_name: Some(format!(
                            "{} (0x{:02X})",
                            session.short_name, session.level
                        )),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: u64::from(session.level),
                        },
                    },
                ],
            });

            self.pos_responses.push(MessageSpec {
                id: pr_id.clone(),
                short_name: sanitize_short_name(&format!("PR_{stem}")),
                long_name: Some(format!(
                    "DiagnosticSessionControl 0x50 Positive Response ({})",
                    session.short_name
                )),
                params: vec![
                    ParamSpec {
                        short_name: "SID_PR".to_owned(),
                        long_name: Some("Positive Response SID 0x50".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x50,
                        },
                    },
                    ParamSpec {
                        short_name: "DiagnosticSessionType".to_owned(),
                        long_name: Some(session.short_name.clone()),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: u64::from(session.level),
                        },
                    },
                    ParamSpec {
                        short_name: "P2ServerMax".to_owned(),
                        long_name: Some("P2Server_max (ms)".to_owned()),
                        byte_position: Some(2),
                        kind: ParamKind::Value {
                            dop_id: self.dop_p2_id.clone(),
                        },
                    },
                    ParamSpec {
                        short_name: "P2StarServerMax".to_owned(),
                        long_name: Some("P2*Server_max (10 ms resolution)".to_owned()),
                        byte_position: Some(4),
                        kind: ParamKind::Value {
                            dop_id: self.dop_p2_star_id.clone(),
                        },
                    },
                ],
            });

            let mut sdgs = vec![
                (
                    "SessionLevel".to_owned(),
                    format!("0x{:02X}", session.level),
                ),
                ("P2ServerMaxMs".to_owned(), session.p2_ms.to_string()),
                (
                    "P2StarServerMaxMs".to_owned(),
                    session.p2_star_ms.to_string(),
                ),
            ];
            if let Some(boot) = &session.for_boot {
                sdgs.push(("SessionForBoot".to_owned(), boot.clone()));
            }

            self.services.push(ServiceSpec {
                id: svc_id,
                short_name: sanitize_short_name(&stem),
                long_name: format!(
                    "DiagnosticSessionControl: {} (0x{:02X})",
                    session.short_name, session.level
                ),
                semantic: "SESSION",
                addressing,
                funct_class_id: fc_id.clone(),
                precondition_state_ids: self.preconditions(pre_sessions, pre_security),
                state_transition_ids: self
                    .session_transition_ids
                    .get(&session.level)
                    .cloned()
                    .unwrap_or_default(),
                request_id: req_id,
                pos_response_id: pr_id,
                neg_response_id: self.shared_neg_resp_id.clone(),
                pos_response_suppressable_param: Some("DiagnosticSessionType"),
                sdgs,
            });
        }
    }

    fn build_did_services(&mut self, model: &OdxModel) {
        if model.dids.is_empty() {
            return;
        }
        let fc_id = self.ensure_funct_class("DataIdentifier");
        let allow_read_service = model.services.is_empty() || model.services.contains_key(&0x22);
        let allow_write_service = model.services.is_empty() || model.services.contains_key(&0x2e);

        for did in &model.dids {
            let mut signal_dops: Vec<(&OdxDidSignal, String)> =
                Vec::with_capacity(did.signals.len());
            for sig in &did.signals {
                let (dop_id, byte_length) = self.add_did_signal_dop(did, sig);
                self.did_signal_dops
                    .entry(did.id)
                    .or_default()
                    .push(DidSignalDop {
                        name: sig.short_name.clone(),
                        offset: sig.byte_offset,
                        byte_length,
                        dop_id: dop_id.clone(),
                    });
                signal_dops.push((sig, dop_id));
            }
            let total_bytes: u32 = did
                .signals
                .iter()
                .map(|s| u32::from(s.byte_offset) + u32::from(s.byte_length))
                .max()
                .unwrap_or(1);

            if did.readable && allow_read_service {
                let stem = format!("ReadDID_{:04X}_{}", did.id, did.short_name);
                let req_id = self.ids.alloc("RQ", &stem);
                let pr_id = self.ids.alloc("PR", &stem);
                let svc_id = self.ids.alloc("DS", &stem);

                self.requests.push(MessageSpec {
                    id: req_id.clone(),
                    short_name: sanitize_short_name(&format!("RQ_{stem}")),
                    long_name: Some(format!(
                        "ReadDataByIdentifier 0x22 Request (0x{:04X} {})",
                        did.id, did.short_name
                    )),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_RQ".to_owned(),
                            long_name: Some("Service ID 0x22".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x22,
                            },
                        },
                        ParamSpec {
                            short_name: "DataIdentifier".to_owned(),
                            long_name: Some(format!("0x{:04X} {}", did.id, did.short_name)),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 16,
                                coded_value: u64::from(did.id),
                            },
                        },
                    ],
                });

                let mut resp_params = vec![
                    ParamSpec {
                        short_name: "SID_PR".to_owned(),
                        long_name: Some("Positive Response SID 0x62".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x62,
                        },
                    },
                    ParamSpec {
                        short_name: "DataIdentifier".to_owned(),
                        long_name: Some(format!("0x{:04X} {}", did.id, did.short_name)),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 16,
                            coded_value: u64::from(did.id),
                        },
                    },
                ];
                let mut used_param_names =
                    BTreeSet::from(["SID_PR".to_owned(), "DataIdentifier".to_owned()]);
                for (sig, dop_id) in &signal_dops {
                    let pname = unique_param_name(&sig.short_name, &mut used_param_names);
                    resp_params.push(ParamSpec {
                        short_name: pname,
                        long_name: Some(sig.short_name.clone()),
                        byte_position: Some(3 + u32::from(sig.byte_offset)),
                        kind: ParamKind::Value {
                            dop_id: dop_id.clone(),
                        },
                    });
                }
                self.pos_responses.push(MessageSpec {
                    id: pr_id.clone(),
                    short_name: sanitize_short_name(&format!("PR_{stem}")),
                    long_name: Some(format!(
                        "ReadDataByIdentifier 0x62 Positive Response (0x{:04X} {})",
                        did.id, did.short_name
                    )),
                    params: resp_params,
                });

                let mut sdgs = vec![
                    ("DID".to_owned(), format!("0x{:04X}", did.id)),
                    ("ByteLength".to_owned(), total_bytes.to_string()),
                    (
                        "Access".to_owned(),
                        if did.writable {
                            "ReadWrite".to_owned()
                        } else {
                            "ReadOnly".to_owned()
                        },
                    ),
                ];
                if did.built_in {
                    sdgs.push(("BuiltIn".to_owned(), "true".to_owned()));
                }

                self.services.push(ServiceSpec {
                    id: svc_id,
                    short_name: sanitize_short_name(&stem),
                    long_name: format!(
                        "ReadDataByIdentifier: {} (0x{:04X})",
                        did.short_name, did.id
                    ),
                    semantic: if did.id >= 0xf100 {
                        "IDENTIFICATION"
                    } else {
                        "STOREDDATA"
                    },
                    addressing: "PHYSICAL",
                    funct_class_id: fc_id.clone(),
                    precondition_state_ids: self
                        .preconditions(&did.read_sessions, &did.read_security),
                    state_transition_ids: Vec::new(),
                    request_id: req_id,
                    pos_response_id: pr_id,
                    neg_response_id: self.shared_neg_resp_id.clone(),
                    pos_response_suppressable_param: None,
                    sdgs,
                });
            }

            if did.writable && allow_write_service {
                let stem = format!("WriteDID_{:04X}_{}", did.id, did.short_name);
                let req_id = self.ids.alloc("RQ", &stem);
                let pr_id = self.ids.alloc("PR", &stem);
                let svc_id = self.ids.alloc("DS", &stem);

                let mut req_params = vec![
                    ParamSpec {
                        short_name: "SID_RQ".to_owned(),
                        long_name: Some("Service ID 0x2E".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x2e,
                        },
                    },
                    ParamSpec {
                        short_name: "DataIdentifier".to_owned(),
                        long_name: Some(format!("0x{:04X} {}", did.id, did.short_name)),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 16,
                            coded_value: u64::from(did.id),
                        },
                    },
                ];
                let mut used_param_names =
                    BTreeSet::from(["SID_RQ".to_owned(), "DataIdentifier".to_owned()]);
                for (sig, dop_id) in &signal_dops {
                    let pname = unique_param_name(&sig.short_name, &mut used_param_names);
                    req_params.push(ParamSpec {
                        short_name: pname,
                        long_name: Some(sig.short_name.clone()),
                        byte_position: Some(3 + u32::from(sig.byte_offset)),
                        kind: ParamKind::Value {
                            dop_id: dop_id.clone(),
                        },
                    });
                }

                self.requests.push(MessageSpec {
                    id: req_id.clone(),
                    short_name: sanitize_short_name(&format!("RQ_{stem}")),
                    long_name: Some(format!(
                        "WriteDataByIdentifier 0x2E Request (0x{:04X} {})",
                        did.id, did.short_name
                    )),
                    params: req_params,
                });

                self.pos_responses.push(MessageSpec {
                    id: pr_id.clone(),
                    short_name: sanitize_short_name(&format!("PR_{stem}")),
                    long_name: Some(format!(
                        "WriteDataByIdentifier 0x6E Positive Response (0x{:04X} {})",
                        did.id, did.short_name
                    )),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_PR".to_owned(),
                            long_name: Some("Positive Response SID 0x6E".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x6e,
                            },
                        },
                        ParamSpec {
                            short_name: "DataIdentifier".to_owned(),
                            long_name: Some(format!("0x{:04X} {}", did.id, did.short_name)),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 16,
                                coded_value: u64::from(did.id),
                            },
                        },
                    ],
                });

                self.services.push(ServiceSpec {
                    id: svc_id,
                    short_name: sanitize_short_name(&stem),
                    long_name: format!(
                        "WriteDataByIdentifier: {} (0x{:04X})",
                        did.short_name, did.id
                    ),
                    semantic: "STOREDDATA-WRITE",
                    addressing: "PHYSICAL",
                    funct_class_id: fc_id.clone(),
                    precondition_state_ids: self
                        .preconditions(&did.write_sessions, &did.write_security),
                    state_transition_ids: Vec::new(),
                    request_id: req_id,
                    pos_response_id: pr_id,
                    neg_response_id: self.shared_neg_resp_id.clone(),
                    pos_response_suppressable_param: None,
                    sdgs: vec![
                        ("DID".to_owned(), format!("0x{:04X}", did.id)),
                        ("ByteLength".to_owned(), total_bytes.to_string()),
                        ("Access".to_owned(), "Write".to_owned()),
                    ],
                });
            }
        }
    }

    fn build_security_services(&mut self, model: &OdxModel) {
        let fc_id = self.ensure_funct_class("SecurityAccess");
        let svc_sessions = model
            .services
            .get(&0x27)
            .map(|s| s.sessions.as_slice())
            .unwrap_or(&[]);

        for sec in &model.security_levels {
            self.emit_security_pair(sec, svc_sessions, model.security_reset_on_timeout, &fc_id);
        }
    }

    fn emit_security_pair(
        &mut self,
        sec: &OdxSecurityLevel,
        svc_sessions: &[u8],
        reset_on_timeout: bool,
        fc_id: &str,
    ) {
        let seed_sub = sec.level.saturating_mul(2).saturating_sub(1);
        let key_sub = sec.level.saturating_mul(2);

        let seed_dop = self.add_bytefield_dop(
            &format!("SecuritySeed_L{}_{}", sec.level, sec.short_name),
            format!("Security Seed ({}, {} B)", sec.short_name, sec.seed_size),
            sec.seed_size,
        );
        let key_dop = self.add_bytefield_dop(
            &format!("SecurityKey_L{}_{}", sec.level, sec.short_name),
            format!("Security Key ({}, {} B)", sec.short_name, sec.key_size),
            sec.key_size,
        );

        let base_sdgs = vec![
            ("SecurityLevel".to_owned(), sec.level.to_string()),
            ("SeedSizeBytes".to_owned(), sec.seed_size.to_string()),
            ("KeySizeBytes".to_owned(), sec.key_size.to_string()),
            ("MaxAttempts".to_owned(), sec.max_attempts.to_string()),
            ("DelayTimeMs".to_owned(), sec.delay_ms.to_string()),
            ("BootDelayTimeMs".to_owned(), sec.boot_delay_ms.to_string()),
            (
                "ResetAttemptCounterOnTimeout".to_owned(),
                reset_on_timeout.to_string(),
            ),
        ];

        // RequestSeed (0x27, odd subfunction)
        let seed_stem = format!(
            "SecurityAccess_RequestSeed_L{}_{}",
            sec.level, sec.short_name
        );
        let seed_rq_id = self.ids.alloc("RQ", &seed_stem);
        let seed_pr_id = self.ids.alloc("PR", &seed_stem);
        let seed_ds_id = self.ids.alloc("DS", &seed_stem);
        self.requests.push(MessageSpec {
            id: seed_rq_id.clone(),
            short_name: sanitize_short_name(&format!("RQ_{seed_stem}")),
            long_name: Some(format!(
                "SecurityAccess RequestSeed 0x27 0x{:02X} ({})",
                seed_sub, sec.short_name
            )),
            params: vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x27".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x27,
                    },
                },
                ParamSpec {
                    short_name: "SecurityAccessType".to_owned(),
                    long_name: Some(format!("RequestSeed 0x{:02X}", seed_sub)),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(seed_sub),
                    },
                },
            ],
        });
        self.pos_responses.push(MessageSpec {
            id: seed_pr_id.clone(),
            short_name: sanitize_short_name(&format!("PR_{seed_stem}")),
            long_name: Some(format!(
                "SecurityAccess RequestSeed 0x67 0x{:02X} Positive Response",
                seed_sub
            )),
            params: vec![
                ParamSpec {
                    short_name: "SID_PR".to_owned(),
                    long_name: Some("Positive Response SID 0x67".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x67,
                    },
                },
                ParamSpec {
                    short_name: "SecurityAccessType".to_owned(),
                    long_name: Some(format!("RequestSeed 0x{:02X}", seed_sub)),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(seed_sub),
                    },
                },
                ParamSpec {
                    short_name: "SecuritySeed".to_owned(),
                    long_name: Some(format!("Seed ({} bytes)", sec.seed_size)),
                    byte_position: Some(2),
                    kind: ParamKind::Value { dop_id: seed_dop },
                },
            ],
        });
        self.services.push(ServiceSpec {
            id: seed_ds_id,
            short_name: sanitize_short_name(&seed_stem),
            long_name: format!(
                "SecurityAccess RequestSeed: {} (L{}, 0x{:02X})",
                sec.short_name, sec.level, seed_sub
            ),
            semantic: "SECURITY",
            addressing: "PHYSICAL",
            funct_class_id: fc_id.to_owned(),
            precondition_state_ids: self.preconditions(svc_sessions, &[]),
            state_transition_ids: Vec::new(),
            request_id: seed_rq_id,
            pos_response_id: seed_pr_id,
            neg_response_id: self.shared_neg_resp_id.clone(),
            pos_response_suppressable_param: Some("SecurityAccessType"),
            sdgs: base_sdgs.clone(),
        });

        // SendKey (0x27, even subfunction)
        let key_stem = format!("SecurityAccess_SendKey_L{}_{}", sec.level, sec.short_name);
        let key_rq_id = self.ids.alloc("RQ", &key_stem);
        let key_pr_id = self.ids.alloc("PR", &key_stem);
        let key_ds_id = self.ids.alloc("DS", &key_stem);
        self.requests.push(MessageSpec {
            id: key_rq_id.clone(),
            short_name: sanitize_short_name(&format!("RQ_{key_stem}")),
            long_name: Some(format!(
                "SecurityAccess SendKey 0x27 0x{:02X} ({})",
                key_sub, sec.short_name
            )),
            params: vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x27".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x27,
                    },
                },
                ParamSpec {
                    short_name: "SecurityAccessType".to_owned(),
                    long_name: Some(format!("SendKey 0x{:02X}", key_sub)),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(key_sub),
                    },
                },
                ParamSpec {
                    short_name: "SecurityKey".to_owned(),
                    long_name: Some(format!("Key ({} bytes)", sec.key_size)),
                    byte_position: Some(2),
                    kind: ParamKind::Value { dop_id: key_dop },
                },
            ],
        });
        self.pos_responses.push(MessageSpec {
            id: key_pr_id.clone(),
            short_name: sanitize_short_name(&format!("PR_{key_stem}")),
            long_name: Some(format!(
                "SecurityAccess SendKey 0x67 0x{:02X} Positive Response",
                key_sub
            )),
            params: vec![
                ParamSpec {
                    short_name: "SID_PR".to_owned(),
                    long_name: Some("Positive Response SID 0x67".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x67,
                    },
                },
                ParamSpec {
                    short_name: "SecurityAccessType".to_owned(),
                    long_name: Some(format!("SendKey 0x{:02X}", key_sub)),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(key_sub),
                    },
                },
            ],
        });
        self.services.push(ServiceSpec {
            id: key_ds_id,
            short_name: sanitize_short_name(&key_stem),
            long_name: format!(
                "SecurityAccess SendKey: {} (L{}, 0x{:02X})",
                sec.short_name, sec.level, key_sub
            ),
            semantic: "SECURITY",
            addressing: "PHYSICAL",
            funct_class_id: fc_id.to_owned(),
            precondition_state_ids: self.preconditions(svc_sessions, &[]),
            state_transition_ids: self
                .security_transition_ids
                .get(&sec.level)
                .cloned()
                .into_iter()
                .collect(),
            request_id: key_rq_id,
            pos_response_id: key_pr_id,
            neg_response_id: self.shared_neg_resp_id.clone(),
            pos_response_suppressable_param: Some("SecurityAccessType"),
            sdgs: base_sdgs,
        });
    }

    fn build_routine_services(&mut self, model: &OdxModel) {
        let fc_id = self.ensure_funct_class("RoutineControl");
        let svc_entry = model.services.get(&0x31);
        for routine in &model.routines {
            self.emit_routine(routine, svc_entry.map(|s| s.sessions.as_slice()), &fc_id);
        }
    }

    fn emit_routine(
        &mut self,
        routine: &OdxRoutine,
        fallback_sessions: Option<&[u8]>,
        fc_id: &str,
    ) {
        for action in &routine.actions {
            let stem = format!(
                "Routine_{}_{:04X}_{}",
                action.kind_name, routine.id, routine.short_name
            );
            let req_id = self.ids.alloc("RQ", &stem);
            let pr_id = self.ids.alloc("PR", &stem);
            let svc_id = self.ids.alloc("DS", &stem);

            let mut req_params = vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x31".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x31,
                    },
                },
                ParamSpec {
                    short_name: "RoutineControlType".to_owned(),
                    long_name: Some(format!(
                        "{} (0x{:02X})",
                        action.kind_name, action.subfunction
                    )),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(action.subfunction),
                    },
                },
                ParamSpec {
                    short_name: "RoutineIdentifier".to_owned(),
                    long_name: Some(format!("0x{:04X} {}", routine.id, routine.short_name)),
                    byte_position: Some(2),
                    kind: ParamKind::CodedConst {
                        bit_length: 16,
                        coded_value: u64::from(routine.id),
                    },
                },
            ];
            let mut req_names = BTreeSet::from([
                "SID_RQ".to_owned(),
                "RoutineControlType".to_owned(),
                "RoutineIdentifier".to_owned(),
            ]);
            for sig in &action.request_signals {
                let dop_id = self.add_routine_signal_dop(routine.id, action.kind_name, "In", sig);
                let pname = unique_param_name(&sig.short_name, &mut req_names);
                req_params.push(ParamSpec {
                    short_name: pname,
                    long_name: Some(sig.short_name.clone()),
                    byte_position: Some(4 + u32::from(sig.byte_offset)),
                    kind: ParamKind::Value { dop_id },
                });
            }

            let mut resp_params = vec![
                ParamSpec {
                    short_name: "SID_PR".to_owned(),
                    long_name: Some("Positive Response SID 0x71".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x71,
                    },
                },
                ParamSpec {
                    short_name: "RoutineControlType".to_owned(),
                    long_name: Some(format!(
                        "{} (0x{:02X})",
                        action.kind_name, action.subfunction
                    )),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: u64::from(action.subfunction),
                    },
                },
                ParamSpec {
                    short_name: "RoutineIdentifier".to_owned(),
                    long_name: Some(format!("0x{:04X} {}", routine.id, routine.short_name)),
                    byte_position: Some(2),
                    kind: ParamKind::CodedConst {
                        bit_length: 16,
                        coded_value: u64::from(routine.id),
                    },
                },
            ];
            let mut resp_names = BTreeSet::from([
                "SID_PR".to_owned(),
                "RoutineControlType".to_owned(),
                "RoutineIdentifier".to_owned(),
            ]);
            for sig in &action.response_signals {
                let dop_id = self.add_routine_signal_dop(routine.id, action.kind_name, "Out", sig);
                let pname = unique_param_name(&sig.short_name, &mut resp_names);
                resp_params.push(ParamSpec {
                    short_name: pname,
                    long_name: Some(sig.short_name.clone()),
                    byte_position: Some(4 + u32::from(sig.byte_offset)),
                    kind: ParamKind::Value { dop_id },
                });
            }

            self.requests.push(MessageSpec {
                id: req_id.clone(),
                short_name: sanitize_short_name(&format!("RQ_{stem}")),
                long_name: Some(format!(
                    "RoutineControl {} Request (0x{:04X} {})",
                    action.kind_name, routine.id, routine.short_name
                )),
                params: req_params,
            });
            self.pos_responses.push(MessageSpec {
                id: pr_id.clone(),
                short_name: sanitize_short_name(&format!("PR_{stem}")),
                long_name: Some(format!(
                    "RoutineControl {} Positive Response (0x{:04X} {})",
                    action.kind_name, routine.id, routine.short_name
                )),
                params: resp_params,
            });

            let sessions = if action.sessions.is_empty() {
                fallback_sessions.unwrap_or(&[])
            } else {
                action.sessions.as_slice()
            };
            let req_len: u32 = action
                .request_signals
                .iter()
                .map(|s| u32::from(s.byte_length))
                .sum();
            let resp_len: u32 = action
                .response_signals
                .iter()
                .map(|s| u32::from(s.byte_length))
                .sum();

            self.services.push(ServiceSpec {
                id: svc_id,
                short_name: sanitize_short_name(&stem),
                long_name: format!(
                    "RoutineControl {}: {} (0x{:04X})",
                    action.kind_name, routine.short_name, routine.id
                ),
                semantic: "ROUTINE",
                addressing: "PHYSICAL",
                funct_class_id: fc_id.to_owned(),
                precondition_state_ids: self.preconditions(sessions, &action.security),
                state_transition_ids: Vec::new(),
                request_id: req_id,
                pos_response_id: pr_id,
                neg_response_id: self.shared_neg_resp_id.clone(),
                pos_response_suppressable_param: Some("RoutineControlType"),
                sdgs: vec![
                    ("RID".to_owned(), format!("0x{:04X}", routine.id)),
                    (
                        "SubFunction".to_owned(),
                        format!("0x{:02X}", action.subfunction),
                    ),
                    ("RequestOptionBytes".to_owned(), req_len.to_string()),
                    ("ResponseStatusBytes".to_owned(), resp_len.to_string()),
                ],
            });
        }
    }

    fn add_routine_signal_dop(
        &mut self,
        rid: u16,
        action_kind: &str,
        dir: &str,
        sig: &OdxRoutineSignal,
    ) -> String {
        let stem = format!("RID_{rid:04X}_{action_kind}_{dir}_{}", sig.short_name);
        let id = self.ids.alloc("DOP", &stem);
        let short_name = sanitize_short_name(&stem);
        let (diag_base_type, phys_base_type, display_radix) = classify_odx_types(
            &sig.data_type,
            sig.byte_length,
            &OdxCompuMethod::identical(),
        );
        self.dops.push(DopEntry {
            id: id.clone(),
            short_name,
            long_name: Some(format!(
                "Routine 0x{rid:04X} {action_kind} {dir}: {}",
                sig.short_name
            )),
            bit_length: u32::from(sig.byte_length.max(1)).saturating_mul(8),
            diag_base_type,
            highlow_byte_order: sig.endianness != "LITTLE_ENDIAN",
            phys_base_type,
            display_radix,
            compu: OdxCompuMethod::identical(),
            unit_id: None,
            phys_min: None,
            phys_max: None,
        });
        id
    }

    fn build_dem_and_dtc_services(&mut self, model: &OdxModel, func_or_phys: &'static str) {
        if let Some(dem) = &model.dem
            && !dem.dtcs.is_empty()
        {
            let dtc_dop_id = self.ids.alloc("DTCDOP", "PrimaryFaultMemory");
            let struct_id = self.ids.alloc("STRUCT", "DTCAndStatusRecord");
            let field_id = self.ids.alloc("EOPF", "DTCAndStatusRecordList");
            self.dtc_dop_id = Some(dtc_dop_id);
            self.dtc_list_struct_id = Some(struct_id);
            self.dtc_list_field_id = Some(field_id);

            for dtc in &dem.dtcs {
                if !dtc.freeze_frame_records.is_empty() && !dtc.freeze_frame_dids.is_empty() {
                    let mut params = Vec::new();
                    let mut used_names = BTreeSet::new();
                    let mut cursor = 0u32;
                    for ff_did in &dtc.freeze_frame_dids {
                        if !self.did_signal_dops.contains_key(&ff_did.did) {
                            let dop_id = self.add_bytefield_dop(
                                &format!("FF_DID_{:04X}_{}", ff_did.did, ff_did.short_name),
                                format!(
                                    "FreezeFrame DID 0x{:04X} {} ({} B)",
                                    ff_did.did, ff_did.short_name, ff_did.byte_length
                                ),
                                ff_did.byte_length,
                            );
                            self.did_signal_dops.insert(
                                ff_did.did,
                                vec![DidSignalDop {
                                    name: ff_did.short_name.clone(),
                                    offset: 0,
                                    byte_length: u32::from(ff_did.byte_length.max(1)),
                                    dop_id,
                                }],
                            );
                        }
                        let signals = &self.did_signal_dops[&ff_did.did];
                        let mut span = u32::from(ff_did.byte_length);
                        for signal in signals {
                            span = span.max(u32::from(signal.offset) + signal.byte_length);
                            let mut name = ff_did.short_name.clone();
                            if signals.len() > 1 {
                                name.push('_');
                                name.push_str(&signal.name);
                            }
                            params.push(ParamSpec {
                                short_name: unique_param_name(
                                    &format!("DID_{:04X}_{name}", ff_did.did),
                                    &mut used_names,
                                ),
                                long_name: Some(format!("0x{:04X} {name}", ff_did.did)),
                                byte_position: Some(
                                    cursor.saturating_add(u32::from(signal.offset)),
                                ),
                                kind: ParamKind::Value {
                                    dop_id: signal.dop_id.clone(),
                                },
                            });
                        }
                        cursor = cursor.saturating_add(span);
                    }
                    let env_stem = format!("FreezeFrame_{:06X}_{}", dtc.dtc_code, dtc.event_name);
                    let env_id = self.ids.alloc("ENVD", &env_stem);
                    self.env_datas.push(EnvDataSpec {
                        id: env_id,
                        short_name: sanitize_short_name(&env_stem),
                        long_name: format!(
                            "Freeze Frame Snapshot for DTC 0x{:06X} ({})",
                            dtc.dtc_code, dtc.event_name
                        ),
                        dtc_code: dtc.dtc_code,
                        record_numbers: dtc.freeze_frame_records.clone(),
                        params,
                    });
                }
            }
            if !self.env_datas.is_empty() {
                self.env_data_desc_id = Some(self.ids.alloc("ENVDD", "PrimaryFreezeFrames"));
            }
        }

        // 0x19 ReadDTCInformation
        if let Some(svc_19) = model.services.get(&0x19) {
            let fc_id = self.ensure_funct_class("FaultMemory");
            let pre = self.preconditions(&svc_19.sessions, &svc_19.security);
            let sub_ids: Vec<u8> = if svc_19.subfunctions.is_empty() {
                vec![0x01, 0x02]
            } else {
                svc_19.subfunctions.keys().copied().collect()
            };
            for sub in sub_ids {
                match sub {
                    0x01 => self.emit_19_01(&fc_id, &pre),
                    0x02 => self.emit_19_02(&fc_id, &pre),
                    0x04 => self.emit_19_04(&fc_id, &pre),
                    _ => {}
                }
            }
        }

        // 0x14 ClearDiagnosticInformation
        if let Some(svc_14) = model.services.get(&0x14) {
            let fc_id = self.ensure_funct_class("FaultMemory");
            let pre = self.preconditions(&svc_14.sessions, &svc_14.security);
            let stem = "ClearDiagnosticInformation";
            let req_id = self.ids.alloc("RQ", stem);
            let pr_id = self.ids.alloc("PR", stem);
            let svc_id = self.ids.alloc("DS", stem);
            self.requests.push(MessageSpec {
                id: req_id.clone(),
                short_name: sanitize_short_name(&format!("RQ_{stem}")),
                long_name: Some("ClearDiagnosticInformation 0x14 Request".to_owned()),
                params: vec![
                    ParamSpec {
                        short_name: "SID_RQ".to_owned(),
                        long_name: Some("Service ID 0x14".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x14,
                        },
                    },
                    ParamSpec {
                        short_name: "GroupOfDTC".to_owned(),
                        long_name: Some("3-byte DTC group mask (0xFFFFFF = All DTCs)".to_owned()),
                        byte_position: Some(1),
                        kind: ParamKind::Value {
                            dop_id: self.dop_uint24_id.clone(),
                        },
                    },
                ],
            });
            self.pos_responses.push(MessageSpec {
                id: pr_id.clone(),
                short_name: sanitize_short_name(&format!("PR_{stem}")),
                long_name: Some("ClearDiagnosticInformation 0x54 Positive Response".to_owned()),
                params: vec![ParamSpec {
                    short_name: "SID_PR".to_owned(),
                    long_name: Some("Positive Response SID 0x54".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x54,
                    },
                }],
            });
            self.services.push(ServiceSpec {
                id: svc_id,
                short_name: sanitize_short_name(stem),
                long_name: "ClearDiagnosticInformation (0x14)".to_owned(),
                semantic: "FAULTCLEAR",
                addressing: func_or_phys,
                funct_class_id: fc_id,
                precondition_state_ids: pre,
                state_transition_ids: Vec::new(),
                request_id: req_id,
                pos_response_id: pr_id,
                neg_response_id: self.shared_neg_resp_id.clone(),
                pos_response_suppressable_param: None,
                sdgs: vec![("GroupOfDTCAll".to_owned(), "0xFFFFFF".to_owned())],
            });
        }
    }

    fn emit_19_01(&mut self, fc_id: &str, pre: &[String]) {
        let stem = "ReadDTCInformation_ReportNumberOfDTCByStatusMask";
        let req_id = self.ids.alloc("RQ", stem);
        let pr_id = self.ids.alloc("PR", stem);
        let svc_id = self.ids.alloc("DS", stem);
        self.requests.push(MessageSpec {
            id: req_id.clone(),
            short_name: sanitize_short_name(&format!("RQ_{stem}")),
            long_name: Some("ReadDTCInformation 0x19 0x01 Request".to_owned()),
            params: vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x19".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x19,
                    },
                },
                ParamSpec {
                    short_name: "ReportType".to_owned(),
                    long_name: Some("reportNumberOfDTCByStatusMask (0x01)".to_owned()),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x01,
                    },
                },
                ParamSpec {
                    short_name: "DTCStatusMask".to_owned(),
                    long_name: Some("ISO 14229-1 DTC Status Mask".to_owned()),
                    byte_position: Some(2),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
            ],
        });
        self.pos_responses.push(MessageSpec {
            id: pr_id.clone(),
            short_name: sanitize_short_name(&format!("PR_{stem}")),
            long_name: Some("ReadDTCInformation 0x59 0x01 Positive Response".to_owned()),
            params: vec![
                ParamSpec {
                    short_name: "SID_PR".to_owned(),
                    long_name: Some("Positive Response SID 0x59".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x59,
                    },
                },
                ParamSpec {
                    short_name: "ReportType".to_owned(),
                    long_name: Some("reportNumberOfDTCByStatusMask (0x01)".to_owned()),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x01,
                    },
                },
                ParamSpec {
                    short_name: "DTCStatusAvailabilityMask".to_owned(),
                    long_name: Some("DTC Status Availability Mask".to_owned()),
                    byte_position: Some(2),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
                ParamSpec {
                    short_name: "DTCFormatIdentifier".to_owned(),
                    long_name: Some("ISO 14229-1 DTC Format Identifier".to_owned()),
                    byte_position: Some(3),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
                ParamSpec {
                    short_name: "DTCCount".to_owned(),
                    long_name: Some("Matching DTC Count".to_owned()),
                    byte_position: Some(4),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint16_id.clone(),
                    },
                },
            ],
        });
        self.services.push(ServiceSpec {
            id: svc_id,
            short_name: sanitize_short_name(stem),
            long_name: "ReadDTCInformation: reportNumberOfDTCByStatusMask (0x19 0x01)".to_owned(),
            semantic: "FAULTREAD",
            addressing: "PHYSICAL",
            funct_class_id: fc_id.to_owned(),
            precondition_state_ids: pre.to_vec(),
            state_transition_ids: Vec::new(),
            request_id: req_id,
            pos_response_id: pr_id,
            neg_response_id: self.shared_neg_resp_id.clone(),
            pos_response_suppressable_param: Some("ReportType"),
            sdgs: vec![("SubFunction".to_owned(), "0x01".to_owned())],
        });
    }

    fn emit_19_02(&mut self, fc_id: &str, pre: &[String]) {
        let stem = "ReadDTCInformation_ReportDTCByStatusMask";
        let req_id = self.ids.alloc("RQ", stem);
        let pr_id = self.ids.alloc("PR", stem);
        let svc_id = self.ids.alloc("DS", stem);
        self.requests.push(MessageSpec {
            id: req_id.clone(),
            short_name: sanitize_short_name(&format!("RQ_{stem}")),
            long_name: Some("ReadDTCInformation 0x19 0x02 Request".to_owned()),
            params: vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x19".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x19,
                    },
                },
                ParamSpec {
                    short_name: "ReportType".to_owned(),
                    long_name: Some("reportDTCByStatusMask (0x02)".to_owned()),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x02,
                    },
                },
                ParamSpec {
                    short_name: "DTCStatusMask".to_owned(),
                    long_name: Some("ISO 14229-1 DTC Status Mask".to_owned()),
                    byte_position: Some(2),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
            ],
        });
        let mut resp_params = vec![
            ParamSpec {
                short_name: "SID_PR".to_owned(),
                long_name: Some("Positive Response SID 0x59".to_owned()),
                byte_position: Some(0),
                kind: ParamKind::CodedConst {
                    bit_length: 8,
                    coded_value: 0x59,
                },
            },
            ParamSpec {
                short_name: "ReportType".to_owned(),
                long_name: Some("reportDTCByStatusMask (0x02)".to_owned()),
                byte_position: Some(1),
                kind: ParamKind::CodedConst {
                    bit_length: 8,
                    coded_value: 0x02,
                },
            },
            ParamSpec {
                short_name: "DTCStatusAvailabilityMask".to_owned(),
                long_name: Some("DTC Status Availability Mask".to_owned()),
                byte_position: Some(2),
                kind: ParamKind::Value {
                    dop_id: self.dop_uint8_id.clone(),
                },
            },
        ];
        if let Some(field_id) = &self.dtc_list_field_id {
            resp_params.push(ParamSpec {
                short_name: "DTCAndStatusRecordList".to_owned(),
                long_name: Some("List of 3-byte DTC and 1-byte Status records".to_owned()),
                byte_position: Some(3),
                kind: ParamKind::Value {
                    dop_id: field_id.clone(),
                },
            });
        }
        self.pos_responses.push(MessageSpec {
            id: pr_id.clone(),
            short_name: sanitize_short_name(&format!("PR_{stem}")),
            long_name: Some("ReadDTCInformation 0x59 0x02 Positive Response".to_owned()),
            params: resp_params,
        });
        self.services.push(ServiceSpec {
            id: svc_id,
            short_name: sanitize_short_name(stem),
            long_name: "ReadDTCInformation: reportDTCByStatusMask (0x19 0x02)".to_owned(),
            semantic: "FAULTREAD",
            addressing: "PHYSICAL",
            funct_class_id: fc_id.to_owned(),
            precondition_state_ids: pre.to_vec(),
            state_transition_ids: Vec::new(),
            request_id: req_id,
            pos_response_id: pr_id,
            neg_response_id: self.shared_neg_resp_id.clone(),
            pos_response_suppressable_param: Some("ReportType"),
            sdgs: vec![("SubFunction".to_owned(), "0x02".to_owned())],
        });
    }

    fn emit_19_04(&mut self, fc_id: &str, pre: &[String]) {
        let stem = "ReadDTCInformation_ReportDTCSnapshotRecordByDTCNumber";
        let req_id = self.ids.alloc("RQ", stem);
        let pr_id = self.ids.alloc("PR", stem);
        let svc_id = self.ids.alloc("DS", stem);
        let dtc_ref = self
            .dtc_dop_id
            .clone()
            .unwrap_or_else(|| self.dop_uint24_id.clone());

        self.requests.push(MessageSpec {
            id: req_id.clone(),
            short_name: sanitize_short_name(&format!("RQ_{stem}")),
            long_name: Some("ReadDTCInformation 0x19 0x04 Request".to_owned()),
            params: vec![
                ParamSpec {
                    short_name: "SID_RQ".to_owned(),
                    long_name: Some("Service ID 0x19".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x19,
                    },
                },
                ParamSpec {
                    short_name: "ReportType".to_owned(),
                    long_name: Some("reportDTCSnapshotRecordByDTCNumber (0x04)".to_owned()),
                    byte_position: Some(1),
                    kind: ParamKind::CodedConst {
                        bit_length: 8,
                        coded_value: 0x04,
                    },
                },
                ParamSpec {
                    short_name: "DTCMaskRecord".to_owned(),
                    long_name: Some("24-bit DTC Number".to_owned()),
                    byte_position: Some(2),
                    kind: ParamKind::Value {
                        dop_id: dtc_ref.clone(),
                    },
                },
                ParamSpec {
                    short_name: "DTCSnapshotRecordNumber".to_owned(),
                    long_name: Some("Snapshot Record Number (0xFF = All)".to_owned()),
                    byte_position: Some(5),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
            ],
        });

        let mut resp_params = vec![
            ParamSpec {
                short_name: "SID_PR".to_owned(),
                long_name: Some("Positive Response SID 0x59".to_owned()),
                byte_position: Some(0),
                kind: ParamKind::CodedConst {
                    bit_length: 8,
                    coded_value: 0x59,
                },
            },
            ParamSpec {
                short_name: "ReportType".to_owned(),
                long_name: Some("reportDTCSnapshotRecordByDTCNumber (0x04)".to_owned()),
                byte_position: Some(1),
                kind: ParamKind::CodedConst {
                    bit_length: 8,
                    coded_value: 0x04,
                },
            },
            ParamSpec {
                short_name: "DTCRecord".to_owned(),
                long_name: Some("24-bit DTC Number".to_owned()),
                byte_position: Some(2),
                kind: ParamKind::Value { dop_id: dtc_ref },
            },
            ParamSpec {
                short_name: "StatusOfDTC".to_owned(),
                long_name: Some("ISO 14229-1 DTC Status Byte".to_owned()),
                byte_position: Some(5),
                kind: ParamKind::Value {
                    dop_id: self.dop_uint8_id.clone(),
                },
            },
            ParamSpec {
                short_name: "DTCSnapshotRecordNumber".to_owned(),
                long_name: Some("Snapshot Record Number".to_owned()),
                byte_position: Some(6),
                kind: ParamKind::Value {
                    dop_id: self.dop_uint8_id.clone(),
                },
            },
            ParamSpec {
                short_name: "DTCSnapshotRecordNumberOfIdentifiers".to_owned(),
                long_name: Some("Number of DIDs in Snapshot Record".to_owned()),
                byte_position: Some(7),
                kind: ParamKind::Value {
                    dop_id: self.dop_uint8_id.clone(),
                },
            },
        ];
        if let Some(env_desc_id) = &self.env_data_desc_id {
            resp_params.push(ParamSpec {
                short_name: "DTCSnapshotData".to_owned(),
                long_name: Some("Freeze Frame Environment Data Record".to_owned()),
                byte_position: Some(8),
                kind: ParamKind::Value {
                    dop_id: env_desc_id.clone(),
                },
            });
        }

        self.pos_responses.push(MessageSpec {
            id: pr_id.clone(),
            short_name: sanitize_short_name(&format!("PR_{stem}")),
            long_name: Some("ReadDTCInformation 0x59 0x04 Positive Response".to_owned()),
            params: resp_params,
        });
        self.services.push(ServiceSpec {
            id: svc_id,
            short_name: sanitize_short_name(stem),
            long_name: "ReadDTCInformation: reportDTCSnapshotRecordByDTCNumber (0x19 0x04)"
                .to_owned(),
            semantic: "FAULTREAD",
            addressing: "PHYSICAL",
            funct_class_id: fc_id.to_owned(),
            precondition_state_ids: pre.to_vec(),
            state_transition_ids: Vec::new(),
            request_id: req_id,
            pos_response_id: pr_id,
            neg_response_id: self.shared_neg_resp_id.clone(),
            pos_response_suppressable_param: Some("ReportType"),
            sdgs: vec![("SubFunction".to_owned(), "0x04".to_owned())],
        });
    }

    fn build_auxiliary_services(&mut self, model: &OdxModel, func_or_phys: &'static str) {
        // 0x3E TesterPresent
        if model.services.contains_key(&0x3e) {
            let fc_id = self.ensure_funct_class("TesterPresent");
            let stem = "TesterPresent";
            let req_id = self.ids.alloc("RQ", stem);
            let pr_id = self.ids.alloc("PR", stem);
            let svc_id = self.ids.alloc("DS", stem);
            self.requests.push(MessageSpec {
                id: req_id.clone(),
                short_name: sanitize_short_name(&format!("RQ_{stem}")),
                long_name: Some("TesterPresent 0x3E 0x00 Request".to_owned()),
                params: vec![
                    ParamSpec {
                        short_name: "SID_RQ".to_owned(),
                        long_name: Some("Service ID 0x3E".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x3e,
                        },
                    },
                    ParamSpec {
                        short_name: "ZeroSubFunction".to_owned(),
                        long_name: Some("Zero Sub-function (0x00)".to_owned()),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x00,
                        },
                    },
                ],
            });
            self.pos_responses.push(MessageSpec {
                id: pr_id.clone(),
                short_name: sanitize_short_name(&format!("PR_{stem}")),
                long_name: Some("TesterPresent 0x7E 0x00 Positive Response".to_owned()),
                params: vec![
                    ParamSpec {
                        short_name: "SID_PR".to_owned(),
                        long_name: Some("Positive Response SID 0x7E".to_owned()),
                        byte_position: Some(0),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x7e,
                        },
                    },
                    ParamSpec {
                        short_name: "ZeroSubFunction".to_owned(),
                        long_name: Some("Zero Sub-function (0x00)".to_owned()),
                        byte_position: Some(1),
                        kind: ParamKind::CodedConst {
                            bit_length: 8,
                            coded_value: 0x00,
                        },
                    },
                ],
            });
            self.services.push(ServiceSpec {
                id: svc_id,
                short_name: sanitize_short_name(stem),
                long_name: "TesterPresent (0x3E)".to_owned(),
                semantic: "TESTERPRESENT",
                addressing: func_or_phys,
                funct_class_id: fc_id,
                precondition_state_ids: Vec::new(),
                state_transition_ids: Vec::new(),
                request_id: req_id,
                pos_response_id: pr_id,
                neg_response_id: self.shared_neg_resp_id.clone(),
                pos_response_suppressable_param: Some("ZeroSubFunction"),
                sdgs: Vec::new(),
            });
        }

        // 0x85 ControlDTCSetting
        if let Some(svc_85) = model.services.get(&0x85) {
            let fc_id = self.ensure_funct_class("FaultMemory");
            let pre = self.preconditions(&svc_85.sessions, &svc_85.security);
            let subs: Vec<u8> = if svc_85.subfunctions.is_empty() {
                vec![0x01, 0x02]
            } else {
                svc_85.subfunctions.keys().copied().collect()
            };
            for sub in subs {
                let label = match sub {
                    0x01 => "On",
                    0x02 => "Off",
                    _ => "Setting",
                };
                let stem = format!("ControlDTCSetting_{label}");
                let req_id = self.ids.alloc("RQ", &stem);
                let pr_id = self.ids.alloc("PR", &stem);
                let svc_id = self.ids.alloc("DS", &stem);
                self.requests.push(MessageSpec {
                    id: req_id.clone(),
                    short_name: sanitize_short_name(&format!("RQ_{stem}")),
                    long_name: Some(format!("ControlDTCSetting 0x85 0x{sub:02X} Request")),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_RQ".to_owned(),
                            long_name: Some("Service ID 0x85".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x85,
                            },
                        },
                        ParamSpec {
                            short_name: "DTCSettingType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                    ],
                });
                self.pos_responses.push(MessageSpec {
                    id: pr_id.clone(),
                    short_name: sanitize_short_name(&format!("PR_{stem}")),
                    long_name: Some(format!(
                        "ControlDTCSetting 0xC5 0x{sub:02X} Positive Response"
                    )),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_PR".to_owned(),
                            long_name: Some("Positive Response SID 0xC5".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0xc5,
                            },
                        },
                        ParamSpec {
                            short_name: "DTCSettingType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                    ],
                });
                self.services.push(ServiceSpec {
                    id: svc_id,
                    short_name: sanitize_short_name(&stem),
                    long_name: format!("ControlDTCSetting: {label} (0x85 0x{sub:02X})"),
                    semantic: "CONTROL",
                    addressing: func_or_phys,
                    funct_class_id: fc_id.clone(),
                    precondition_state_ids: pre.clone(),
                    state_transition_ids: Vec::new(),
                    request_id: req_id,
                    pos_response_id: pr_id,
                    neg_response_id: self.shared_neg_resp_id.clone(),
                    pos_response_suppressable_param: Some("DTCSettingType"),
                    sdgs: vec![("SubFunction".to_owned(), format!("0x{sub:02X}"))],
                });
            }
        }

        // 0x28 CommunicationControl
        if let Some(svc_28) = model.services.get(&0x28) {
            let fc_id = self.ensure_funct_class("CommunicationControl");
            let subnets_csv = model
                .com_control_subnets
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join(",");
            let subs: Vec<u8> = if svc_28.subfunctions.is_empty() {
                vec![0x00, 0x01, 0x02, 0x03]
            } else {
                svc_28.subfunctions.keys().copied().collect()
            };
            for sub in subs {
                let sub_entry = svc_28.subfunctions.get(&sub);
                let sessions = sub_entry
                    .filter(|s| !s.sessions.is_empty())
                    .map(|s| s.sessions.as_slice())
                    .unwrap_or(&svc_28.sessions);
                let security = sub_entry
                    .filter(|s| !s.security.is_empty())
                    .map(|s| s.security.as_slice())
                    .unwrap_or(&svc_28.security);
                let label = match sub {
                    0x00 => "EnableRxAndTx",
                    0x01 => "EnableRxAndDisableTx",
                    0x02 => "DisableRxAndEnableTx",
                    0x03 => "DisableRxAndTx",
                    _ => "Mode",
                };
                let stem = format!("CommunicationControl_{label}");
                let req_id = self.ids.alloc("RQ", &stem);
                let pr_id = self.ids.alloc("PR", &stem);
                let svc_id = self.ids.alloc("DS", &stem);
                self.requests.push(MessageSpec {
                    id: req_id.clone(),
                    short_name: sanitize_short_name(&format!("RQ_{stem}")),
                    long_name: Some(format!("CommunicationControl 0x28 0x{sub:02X} Request")),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_RQ".to_owned(),
                            long_name: Some("Service ID 0x28".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x28,
                            },
                        },
                        ParamSpec {
                            short_name: "ControlType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                        ParamSpec {
                            short_name: "CommunicationType".to_owned(),
                            long_name: Some("Communication Type & Subnet".to_owned()),
                            byte_position: Some(2),
                            kind: ParamKind::Value {
                                dop_id: self.dop_uint8_id.clone(),
                            },
                        },
                    ],
                });
                self.pos_responses.push(MessageSpec {
                    id: pr_id.clone(),
                    short_name: sanitize_short_name(&format!("PR_{stem}")),
                    long_name: Some(format!(
                        "CommunicationControl 0x68 0x{sub:02X} Positive Response"
                    )),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_PR".to_owned(),
                            long_name: Some("Positive Response SID 0x68".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x68,
                            },
                        },
                        ParamSpec {
                            short_name: "ControlType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                    ],
                });
                let mut sdgs = vec![("SubFunction".to_owned(), format!("0x{sub:02X}"))];
                if !subnets_csv.is_empty() {
                    sdgs.push(("Subnets".to_owned(), subnets_csv.clone()));
                }
                self.services.push(ServiceSpec {
                    id: svc_id,
                    short_name: sanitize_short_name(&stem),
                    long_name: format!("CommunicationControl: {label} (0x28 0x{sub:02X})"),
                    semantic: "COMMUNICATIONCONTROL",
                    addressing: func_or_phys,
                    funct_class_id: fc_id.clone(),
                    precondition_state_ids: self.preconditions(sessions, security),
                    state_transition_ids: Vec::new(),
                    request_id: req_id,
                    pos_response_id: pr_id,
                    neg_response_id: self.shared_neg_resp_id.clone(),
                    pos_response_suppressable_param: Some("ControlType"),
                    sdgs,
                });
            }
        }

        // 0x11 ECUReset
        if let Some(svc_11) = model.services.get(&0x11) {
            let fc_id = self.ensure_funct_class("EcuReset");
            let subs: Vec<u8> = if svc_11.subfunctions.is_empty() {
                model.ecu_resets.iter().map(|r| r.id).collect()
            } else {
                svc_11.subfunctions.keys().copied().collect()
            };
            for sub in subs {
                let sub_entry = svc_11.subfunctions.get(&sub);
                let sessions = sub_entry
                    .filter(|s| !s.sessions.is_empty())
                    .map(|s| s.sessions.as_slice())
                    .unwrap_or(&svc_11.sessions);
                let security = sub_entry
                    .filter(|s| !s.security.is_empty())
                    .map(|s| s.security.as_slice())
                    .unwrap_or(&svc_11.security);
                let reset_meta = model.ecu_resets.iter().find(|r| r.id == sub);
                let label = match sub {
                    0x01 => "HardReset",
                    0x02 => "KeyOffOnReset",
                    0x03 => "SoftReset",
                    _ => reset_meta.map(|r| r.short_name.as_str()).unwrap_or("Reset"),
                };
                let stem = format!("ECUReset_{label}");
                let req_id = self.ids.alloc("RQ", &stem);
                let pr_id = self.ids.alloc("PR", &stem);
                let svc_id = self.ids.alloc("DS", &stem);
                self.requests.push(MessageSpec {
                    id: req_id.clone(),
                    short_name: sanitize_short_name(&format!("RQ_{stem}")),
                    long_name: Some(format!("ECUReset 0x11 0x{sub:02X} Request")),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_RQ".to_owned(),
                            long_name: Some("Service ID 0x11".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x11,
                            },
                        },
                        ParamSpec {
                            short_name: "ResetType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                    ],
                });
                self.pos_responses.push(MessageSpec {
                    id: pr_id.clone(),
                    short_name: sanitize_short_name(&format!("PR_{stem}")),
                    long_name: Some(format!("ECUReset 0x51 0x{sub:02X} Positive Response")),
                    params: vec![
                        ParamSpec {
                            short_name: "SID_PR".to_owned(),
                            long_name: Some("Positive Response SID 0x51".to_owned()),
                            byte_position: Some(0),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: 0x51,
                            },
                        },
                        ParamSpec {
                            short_name: "ResetType".to_owned(),
                            long_name: Some(format!("{label} (0x{sub:02X})")),
                            byte_position: Some(1),
                            kind: ParamKind::CodedConst {
                                bit_length: 8,
                                coded_value: u64::from(sub),
                            },
                        },
                    ],
                });
                let mut sdgs = vec![("SubFunction".to_owned(), format!("0x{sub:02X}"))];
                if let Some(policy) = reset_meta.and_then(|r| r.response_policy.as_ref()) {
                    sdgs.push(("ResponseTiming".to_owned(), policy.clone()));
                }
                self.services.push(ServiceSpec {
                    id: svc_id,
                    short_name: sanitize_short_name(&stem),
                    long_name: format!("ECUReset: {label} (0x11 0x{sub:02X})"),
                    semantic: "ECURESET",
                    addressing: func_or_phys,
                    funct_class_id: fc_id.clone(),
                    precondition_state_ids: self.preconditions(sessions, security),
                    state_transition_ids: Vec::new(),
                    request_id: req_id,
                    pos_response_id: pr_id,
                    neg_response_id: self.shared_neg_resp_id.clone(),
                    pos_response_suppressable_param: Some("ResetType"),
                    sdgs,
                });
            }
        }
    }

    fn render(mut self, model: &OdxModel) -> (String, OdxSummary) {
        let mut out = String::with_capacity(16 * 1024);
        let ecu_short = sanitize_short_name(&model.ecu_name);
        let dlc_id = self.ids.alloc("DLC", &ecu_short);
        let bv_id = self.ids.alloc("BV", &ecu_short);
        let meta_sdgc_id = self.ids.alloc("SDGC", "AutraExportMetadata");
        let tp_sdgc_id = self.ids.alloc("SDGC", "DoCANCommunicationParameters");

        out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        let _ = writeln!(
            out,
            "<ODX MODEL-VERSION=\"{ODX_MODEL_VERSION}\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:noNamespaceSchemaLocation=\"odx.xsd\">"
        );
        let _ = writeln!(out, "  <DIAG-LAYER-CONTAINER ID=\"{}\">", esc_attr(&dlc_id));
        let _ = writeln!(
            out,
            "    <SHORT-NAME>{}_Diagnostics</SHORT-NAME>",
            esc_text(&ecu_short)
        );
        let _ = writeln!(
            out,
            "    <LONG-NAME>{} Diagnostic Database (ODX-D)</LONG-NAME>",
            esc_text(&model.ecu_name)
        );
        let _ = writeln!(
            out,
            "    <DESC><p>ISO 22901-1 (ODX {ODX_MODEL_VERSION}) diagnostic database exported from AUTOSAR Classic ECU {}.</p></DESC>",
            esc_text(&model.ecu_name)
        );
        out.push_str("    <ADMIN-DATA>\n");
        out.push_str("      <LANGUAGE>en-US</LANGUAGE>\n");
        out.push_str("    </ADMIN-DATA>\n");
        out.push_str("    <SDGS>\n");
        out.push_str("      <SDG SI=\"AutraExport\">\n");
        let _ = writeln!(
            out,
            "        <SDG-CAPTION ID=\"{}\"><SHORT-NAME>AutraExportMetadata</SHORT-NAME></SDG-CAPTION>",
            esc_attr(&meta_sdgc_id)
        );
        let _ = writeln!(
            out,
            "        <SD SI=\"Generator\">Autra {}</SD>",
            esc_text(crate::report::AUTRA_VERSION)
        );
        out.push_str("        <SD SI=\"Standard\">ISO 22901-1 ODX-D 2.2.0</SD>\n");
        out.push_str("      </SDG>\n");
        out.push_str("    </SDGS>\n");
        out.push_str("    <BASE-VARIANTS>\n");
        let _ = writeln!(out, "      <BASE-VARIANT ID=\"{}\">", esc_attr(&bv_id));
        let _ = writeln!(
            out,
            "        <SHORT-NAME>{}</SHORT-NAME>",
            esc_text(&ecu_short)
        );
        let _ = writeln!(
            out,
            "        <LONG-NAME>{} Base Variant</LONG-NAME>",
            esc_text(&model.ecu_name)
        );
        let _ = writeln!(
            out,
            "        <DESC><p>Single-source diagnostic description for {} (Dcm/CanTp/Dem).</p></DESC>",
            esc_text(&model.ecu_name)
        );

        // DoCAN communication parameters in BASE-VARIANT SDGS
        let tp_sdgs = build_transport_sdgs(model);
        if !tp_sdgs.is_empty() {
            out.push_str("        <SDGS>\n");
            out.push_str("          <SDG SI=\"DoCAN_CommunicationParameters\">\n");
            let _ = writeln!(
                out,
                "            <SDG-CAPTION ID=\"{}\"><SHORT-NAME>DoCAN_CommunicationParameters</SHORT-NAME></SDG-CAPTION>",
                esc_attr(&tp_sdgc_id)
            );
            for (k, v) in tp_sdgs {
                let _ = writeln!(
                    out,
                    "            <SD SI=\"{}\">{}</SD>",
                    esc_attr(&k),
                    esc_text(&v)
                );
            }
            out.push_str("          </SDG>\n");
            out.push_str("        </SDGS>\n");
        }

        // FUNCT-CLASSS
        if !self.funct_classes.is_empty() {
            out.push_str("        <FUNCT-CLASSS>\n");
            for (fc_id, fc_name) in &self.funct_classes {
                let _ = writeln!(
                    out,
                    "          <FUNCT-CLASS ID=\"{}\"><SHORT-NAME>{}</SHORT-NAME></FUNCT-CLASS>",
                    esc_attr(fc_id),
                    esc_text(&sanitize_short_name(fc_name))
                );
            }
            out.push_str("        </FUNCT-CLASSS>\n");
        }

        // DIAG-DATA-DICTIONARY-SPEC
        out.push_str("        <DIAG-DATA-DICTIONARY-SPEC>\n");
        if let (Some(dtc_dop_id), Some(dem)) = (&self.dtc_dop_id, &model.dem) {
            emit_dtc_dops(&mut out, &mut self.ids, dtc_dop_id, dem);
        }
        if let Some(env_desc_id) = &self.env_data_desc_id {
            out.push_str("          <ENV-DATA-DESCS>\n");
            let _ = writeln!(
                out,
                "            <ENV-DATA-DESC ID=\"{}\">",
                esc_attr(env_desc_id)
            );
            out.push_str("              <SHORT-NAME>PrimaryFreezeFrames</SHORT-NAME>\n");
            out.push_str(
                "              <LONG-NAME>Dem Freeze Frame Environment Data</LONG-NAME>\n",
            );
            out.push_str("              <PARAM-SNREF SHORT-NAME=\"DTCRecord\"/>\n");
            out.push_str("              <ENV-DATA-REFS>\n");
            for env in &self.env_datas {
                let _ = writeln!(
                    out,
                    "                <ENV-DATA-REF ID-REF=\"{}\"/>",
                    esc_attr(&env.id)
                );
            }
            out.push_str("              </ENV-DATA-REFS>\n");
            out.push_str("            </ENV-DATA-DESC>\n");
            out.push_str("          </ENV-DATA-DESCS>\n");
        }
        if !self.dops.is_empty() {
            out.push_str("          <DATA-OBJECT-PROPS>\n");
            for dop in &self.dops {
                emit_dop(&mut out, dop);
            }
            out.push_str("          </DATA-OBJECT-PROPS>\n");
        }
        if let (Some(struct_id), Some(dtc_dop_id)) = (&self.dtc_list_struct_id, &self.dtc_dop_id) {
            out.push_str("          <STRUCTURES>\n");
            let _ = writeln!(
                out,
                "            <STRUCTURE ID=\"{}\">",
                esc_attr(struct_id)
            );
            out.push_str("              <SHORT-NAME>DTCAndStatusRecord</SHORT-NAME>\n");
            out.push_str("              <LONG-NAME>DTC and Status Byte Record</LONG-NAME>\n");
            out.push_str("              <BYTE-SIZE>4</BYTE-SIZE>\n");
            out.push_str("              <PARAMS>\n");
            emit_param(
                &mut out,
                16,
                &ParamSpec {
                    short_name: "DTCRecord".to_owned(),
                    long_name: Some("24-bit DTC Number".to_owned()),
                    byte_position: Some(0),
                    kind: ParamKind::Value {
                        dop_id: dtc_dop_id.clone(),
                    },
                },
            );
            emit_param(
                &mut out,
                16,
                &ParamSpec {
                    short_name: "StatusOfDTC".to_owned(),
                    long_name: Some("ISO 14229-1 DTC Status Byte".to_owned()),
                    byte_position: Some(3),
                    kind: ParamKind::Value {
                        dop_id: self.dop_uint8_id.clone(),
                    },
                },
            );
            out.push_str("              </PARAMS>\n");
            out.push_str("            </STRUCTURE>\n");
            out.push_str("          </STRUCTURES>\n");
        }
        if let (Some(field_id), Some(struct_id)) =
            (&self.dtc_list_field_id, &self.dtc_list_struct_id)
        {
            out.push_str("          <END-OF-PDU-FIELDS>\n");
            let _ = writeln!(
                out,
                "            <END-OF-PDU-FIELD ID=\"{}\">",
                esc_attr(field_id)
            );
            out.push_str("              <SHORT-NAME>DTCAndStatusRecordList</SHORT-NAME>\n");
            out.push_str("              <LONG-NAME>DTC and Status Record List</LONG-NAME>\n");
            let _ = writeln!(
                out,
                "              <BASIC-STRUCTURE-REF ID-REF=\"{}\"/>",
                esc_attr(struct_id)
            );
            out.push_str("            </END-OF-PDU-FIELD>\n");
            out.push_str("          </END-OF-PDU-FIELDS>\n");
        }
        if !self.env_datas.is_empty() {
            out.push_str("          <ENV-DATAS>\n");
            for env in &self.env_datas {
                let sdgc_id = self.ids.alloc("SDGC", &format!("FF_{}", env.short_name));
                let _ = writeln!(out, "            <ENV-DATA ID=\"{}\">", esc_attr(&env.id));
                let _ = writeln!(
                    out,
                    "              <SHORT-NAME>{}</SHORT-NAME>",
                    esc_text(&env.short_name)
                );
                let _ = writeln!(
                    out,
                    "              <LONG-NAME>{}</LONG-NAME>",
                    esc_text(&env.long_name)
                );
                out.push_str("              <SDGS>\n");
                out.push_str("                <SDG SI=\"FreezeFrameMetadata\">\n");
                let _ = writeln!(
                    out,
                    "                  <SDG-CAPTION ID=\"{}\"><SHORT-NAME>FreezeFrameMetadata</SHORT-NAME></SDG-CAPTION>",
                    esc_attr(&sdgc_id)
                );
                let recs = env
                    .record_numbers
                    .iter()
                    .map(|r| format!("0x{r:02X}"))
                    .collect::<Vec<_>>()
                    .join(",");
                let _ = writeln!(
                    out,
                    "                  <SD SI=\"RecordNumbers\">{}</SD>",
                    esc_text(&recs)
                );
                out.push_str("                </SDG>\n");
                out.push_str("              </SDGS>\n");
                out.push_str("              <PARAMS>\n");
                for p in &env.params {
                    emit_param(&mut out, 16, p);
                }
                out.push_str("              </PARAMS>\n");
                out.push_str("              <DTC-VALUES>\n");
                let _ = writeln!(
                    out,
                    "                <DTC-VALUE>{}</DTC-VALUE>",
                    env.dtc_code
                );
                out.push_str("              </DTC-VALUES>\n");
                out.push_str("            </ENV-DATA>\n");
            }
            out.push_str("          </ENV-DATAS>\n");
        }
        if !self.units.is_empty() {
            out.push_str("          <UNIT-SPEC>\n");
            out.push_str("            <UNITS>\n");
            for entry in &self.units {
                let _ = writeln!(out, "              <UNIT ID=\"{}\">", esc_attr(&entry.id));
                let _ = writeln!(
                    out,
                    "                <SHORT-NAME>{}</SHORT-NAME>",
                    esc_text(&sanitize_short_name(&entry.unit.short_name))
                );
                let _ = writeln!(
                    out,
                    "                <DISPLAY-NAME>{}</DISPLAY-NAME>",
                    esc_text(&entry.unit.display_name)
                );
                if let Some(f) = &entry.unit.factor_si_to_unit {
                    let _ = writeln!(
                        out,
                        "                <FACTOR-SI-TO-UNIT>{}</FACTOR-SI-TO-UNIT>",
                        esc_text(f)
                    );
                }
                if let Some(o) = &entry.unit.offset_si_to_unit {
                    let _ = writeln!(
                        out,
                        "                <OFFSET-SI-TO-UNIT>{}</OFFSET-SI-TO-UNIT>",
                        esc_text(o)
                    );
                }
                out.push_str("              </UNIT>\n");
            }
            out.push_str("            </UNITS>\n");
            out.push_str("          </UNIT-SPEC>\n");
        }
        out.push_str("        </DIAG-DATA-DICTIONARY-SPEC>\n");

        // DIAG-COMMS
        if !self.services.is_empty() {
            out.push_str("        <DIAG-COMMS>\n");
            for svc in &self.services {
                emit_service(&mut out, &mut self.ids, svc);
            }
            out.push_str("        </DIAG-COMMS>\n");
        }

        // REQUESTS
        if !self.requests.is_empty() {
            out.push_str("        <REQUESTS>\n");
            for req in &self.requests {
                emit_message(&mut out, "REQUEST", req);
            }
            out.push_str("        </REQUESTS>\n");
        }

        // POS-RESPONSES
        if !self.pos_responses.is_empty() {
            out.push_str("        <POS-RESPONSES>\n");
            for pr in &self.pos_responses {
                emit_message(&mut out, "POS-RESPONSE", pr);
            }
            out.push_str("        </POS-RESPONSES>\n");
        }

        // NEG-RESPONSES
        if !self.neg_responses.is_empty() {
            out.push_str("        <NEG-RESPONSES>\n");
            for nr in &self.neg_responses {
                emit_message(&mut out, "NEG-RESPONSE", nr);
            }
            out.push_str("        </NEG-RESPONSES>\n");
        }

        // STATE-CHARTS
        if !self.state_charts.is_empty() {
            out.push_str("        <STATE-CHARTS>\n");
            for chart in &self.state_charts {
                emit_state_chart(&mut out, chart);
            }
            out.push_str("        </STATE-CHARTS>\n");
        }

        out.push_str("      </BASE-VARIANT>\n");
        out.push_str("    </BASE-VARIANTS>\n");
        out.push_str("  </DIAG-LAYER-CONTAINER>\n");
        out.push_str("</ODX>\n");

        let dtc_count = model.dem.as_ref().map_or(0, |d| d.dtcs.len() as u32);
        let summary = OdxSummary {
            ecu_name: model.ecu_name.clone(),
            session_count: model.sessions.len() as u32,
            did_count: model.dids.len() as u32,
            writable_did_count: model.dids.iter().filter(|d| d.writable).count() as u32,
            security_level_count: model.security_levels.len() as u32,
            routine_count: model.routines.len() as u32,
            dtc_count,
            freeze_frame_count: self.env_datas.len() as u32,
            service_count: self.services.len() as u32,
        };
        (out, summary)
    }
}

pub(super) fn emit_odx_d(model: &OdxModel) -> (String, OdxSummary) {
    let mut emitter = Emitter::new(model);
    emitter.build_all(model);
    emitter.render(model)
}

fn build_transport_sdgs(model: &OdxModel) -> Vec<(String, String)> {
    let tp = &model.transport;
    let mut rows = Vec::new();
    if let Some(id) = tp.phys_req_can_id {
        let width = if tp.phys_req_extended { 8 } else { 3 };
        rows.push(("CP_CanPhysReqId".to_owned(), format!("0x{id:0width$X}")));
        rows.push((
            "CP_CanPhysReqFormat".to_owned(),
            format!(
                "{}{}",
                if tp.phys_req_extended {
                    "29-bit"
                } else {
                    "11-bit"
                },
                if tp.phys_req_fd {
                    " CAN-FD"
                } else {
                    " Classical CAN"
                }
            ),
        ));
    }
    if let Some(id) = tp.phys_resp_can_id {
        let width = if tp.phys_resp_extended { 8 } else { 3 };
        rows.push(("CP_CanRespUSDTId".to_owned(), format!("0x{id:0width$X}")));
        rows.push((
            "CP_CanRespUSDTFormat".to_owned(),
            format!(
                "{}{}",
                if tp.phys_resp_extended {
                    "29-bit"
                } else {
                    "11-bit"
                },
                if tp.phys_resp_fd {
                    " CAN-FD"
                } else {
                    " Classical CAN"
                }
            ),
        ));
    }
    if !tp.func_req_can_ids.is_empty() {
        let formatted = tp
            .func_req_can_ids
            .iter()
            .map(|(id, ext)| {
                let width = if *ext { 8 } else { 3 };
                format!("0x{id:0width$X}")
            })
            .collect::<Vec<_>>()
            .join(",");
        rows.push(("CP_CanFuncReqId".to_owned(), formatted));
    }
    if let Some(v) = tp.p2_ms {
        rows.push(("CP_P2MaxMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.p2_star_ms {
        rows.push(("CP_P2StarMaxMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.s3_ms {
        rows.push(("CP_S3ServerMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_as_ms {
        rows.push(("CP_CanTpNAsMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_bs_ms {
        rows.push(("CP_CanTpNBsMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_cs_ms {
        rows.push(("CP_CanTpNCsMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_ar_ms {
        rows.push(("CP_CanTpNArMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_br_ms {
        rows.push(("CP_CanTpNBrMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.n_cr_ms {
        rows.push(("CP_CanTpNCrMs".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.buffer_bytes {
        rows.push(("CP_MaxBufferBytes".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.padding_byte {
        rows.push(("CP_CanTpPaddingByte".to_owned(), format!("0x{v:02X}")));
    }
    if let Some(v) = tp.rx_block_size {
        rows.push(("CP_CanTpBlockSize".to_owned(), v.to_string()));
    }
    if let Some(v) = tp.max_did_to_read {
        rows.push(("CP_MaxDidToRead".to_owned(), v.to_string()));
    }
    if let Some(dem) = &model.dem {
        rows.push((
            "DemDtcStatusAvailabilityMask".to_owned(),
            format!("0x{:02X}", dem.status_availability_mask),
        ));
        if let Some(max_entries) = dem.max_primary_entries {
            rows.push((
                "DemMaxNumberEventEntryPrimary".to_owned(),
                max_entries.to_string(),
            ));
        }
        rows.push((
            "DemAgingRequiresTestedCycle".to_owned(),
            dem.aging_requires_tested_cycle.to_string(),
        ));
        rows.push((
            "DemAgingRequiresNotFailedCycle".to_owned(),
            dem.aging_requires_not_failed_cycle.to_string(),
        ));
    }
    rows
}

fn emit_dtc_dops(
    out: &mut String,
    ids: &mut IdRegistry,
    dtc_dop_id: &str,
    dem: &super::extract::OdxDem,
) {
    out.push_str("          <DTC-DOPS>\n");
    let _ = writeln!(out, "            <DTC-DOP ID=\"{}\">", esc_attr(dtc_dop_id));
    out.push_str("              <SHORT-NAME>PrimaryFaultMemory</SHORT-NAME>\n");
    out.push_str("              <LONG-NAME>Dem Primary Fault Memory DTC Table</LONG-NAME>\n");
    out.push_str("              <DIAG-CODED-TYPE xsi:type=\"STANDARD-LENGTH-TYPE\" BASE-DATA-TYPE=\"A_UINT32\" IS-HIGHLOW-BYTE-ORDER=\"true\">\n");
    out.push_str("                <BIT-LENGTH>24</BIT-LENGTH>\n");
    out.push_str("              </DIAG-CODED-TYPE>\n");
    out.push_str(
        "              <PHYSICAL-TYPE BASE-DATA-TYPE=\"A_UINT32\" DISPLAY-RADIX=\"HEX\"/>\n",
    );
    out.push_str("              <COMPU-METHOD>\n");
    out.push_str("                <CATEGORY>IDENTICAL</CATEGORY>\n");
    out.push_str("              </COMPU-METHOD>\n");
    out.push_str("              <DTCS>\n");
    for dtc in &dem.dtcs {
        emit_dtc(out, ids, dtc);
    }
    out.push_str("              </DTCS>\n");
    out.push_str("            </DTC-DOP>\n");
    out.push_str("          </DTC-DOPS>\n");
}

fn emit_dtc(out: &mut String, ids: &mut IdRegistry, dtc: &OdxDtc) {
    let dtc_id = ids.alloc("DTC", &format!("{:06X}_{}", dtc.dtc_code, dtc.event_name));
    let sdgc_id = ids.alloc("SDGC", &format!("DTC_{:06X}", dtc.dtc_code));
    let display_code = format!("{:06X}", dtc.dtc_code);

    let mut text_parts = vec![dtc.event_name.clone()];
    text_parts.push(format!("Confirm:{}", dtc.confirmation_threshold));
    if let Some(aging) = dtc.aging_threshold {
        text_parts.push(format!("AgingThreshold:{aging} cycles"));
    }
    if !dtc.freeze_frame_records.is_empty() {
        let recs = dtc
            .freeze_frame_records
            .iter()
            .map(|r| format!("0x{r:02X}"))
            .collect::<Vec<_>>()
            .join(",");
        let dids = dtc
            .freeze_frame_dids
            .iter()
            .map(|d| format!("0x{:04X}({})", d.did, d.short_name))
            .collect::<Vec<_>>()
            .join(",");
        text_parts.push(format!("FreezeFrame[rec={recs}; dids={dids}]"));
    }

    let _ = writeln!(out, "                <DTC ID=\"{}\">", esc_attr(&dtc_id));
    let _ = writeln!(
        out,
        "                  <SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&sanitize_short_name(&dtc.event_name))
    );
    let _ = writeln!(
        out,
        "                  <TROUBLE-CODE>{}</TROUBLE-CODE>",
        dtc.dtc_code
    );
    let _ = writeln!(
        out,
        "                  <DISPLAY-TROUBLE-CODE>{}</DISPLAY-TROUBLE-CODE>",
        esc_text(&display_code)
    );
    let _ = writeln!(
        out,
        "                  <TEXT>{}</TEXT>",
        esc_text(&text_parts.join(" | "))
    );
    if let Some(level) = dtc.priority {
        let _ = writeln!(out, "                  <LEVEL>{level}</LEVEL>");
    }
    out.push_str("                  <SDGS>\n");
    out.push_str("                    <SDG SI=\"DemEventMetadata\">\n");
    let _ = writeln!(
        out,
        "                      <SDG-CAPTION ID=\"{}\"><SHORT-NAME>DemEventMetadata</SHORT-NAME></SDG-CAPTION>",
        esc_attr(&sdgc_id)
    );
    let _ = writeln!(
        out,
        "                      <SD SI=\"EventId\">{}</SD>",
        dtc.event_id
    );
    let _ = writeln!(
        out,
        "                      <SD SI=\"ConfirmationThreshold\">{}</SD>",
        dtc.confirmation_threshold
    );
    let _ = writeln!(
        out,
        "                      <SD SI=\"StorageStrategy\">{}</SD>",
        esc_text(&dtc.storage_strategy)
    );
    if let Some(cycle_name) = &dtc.operation_cycle_name {
        let _ = writeln!(
            out,
            "                      <SD SI=\"OperationCycle\">{}</SD>",
            esc_text(cycle_name)
        );
    }
    if let Some(cycle_id) = dtc.operation_cycle_id {
        let _ = writeln!(
            out,
            "                      <SD SI=\"OperationCycleId\">{cycle_id}</SD>"
        );
    }
    if let Some(aging) = dtc.aging_threshold {
        let _ = writeln!(
            out,
            "                      <SD SI=\"AgingCycleCounterThreshold\">{aging}</SD>"
        );
    }
    if let Some(aging_cycle) = &dtc.aging_cycle_name {
        let _ = writeln!(
            out,
            "                      <SD SI=\"AgingCycle\">{}</SD>",
            esc_text(aging_cycle)
        );
    }
    if !dtc.freeze_frame_records.is_empty() {
        let recs = dtc
            .freeze_frame_records
            .iter()
            .map(|r| format!("0x{r:02X}"))
            .collect::<Vec<_>>()
            .join(",");
        let _ = writeln!(
            out,
            "                      <SD SI=\"FreezeFrameRecordNumbers\">{}</SD>",
            esc_text(&recs)
        );
    }
    if !dtc.freeze_frame_dids.is_empty() {
        let dids = dtc
            .freeze_frame_dids
            .iter()
            .map(|d| format!("0x{:04X}:{}:{}B", d.did, d.short_name, d.byte_length))
            .collect::<Vec<_>>()
            .join(",");
        let _ = writeln!(
            out,
            "                      <SD SI=\"FreezeFrameDids\">{}</SD>",
            esc_text(&dids)
        );
    }
    out.push_str("                    </SDG>\n");
    out.push_str("                  </SDGS>\n");
    out.push_str("                </DTC>\n");
}

fn emit_dop(out: &mut String, dop: &DopEntry) {
    let _ = writeln!(
        out,
        "            <DATA-OBJECT-PROP ID=\"{}\">",
        esc_attr(&dop.id)
    );
    let _ = writeln!(
        out,
        "              <SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&dop.short_name)
    );
    if let Some(long_name) = &dop.long_name {
        let _ = writeln!(
            out,
            "              <LONG-NAME>{}</LONG-NAME>",
            esc_text(long_name)
        );
    }
    emit_compu_method(out, &dop.compu);
    let _ = writeln!(
        out,
        "              <DIAG-CODED-TYPE xsi:type=\"STANDARD-LENGTH-TYPE\" BASE-DATA-TYPE=\"{}\" IS-HIGHLOW-BYTE-ORDER=\"{}\">",
        dop.diag_base_type,
        if dop.highlow_byte_order {
            "true"
        } else {
            "false"
        }
    );
    let _ = writeln!(
        out,
        "                <BIT-LENGTH>{}</BIT-LENGTH>",
        dop.bit_length
    );
    out.push_str("              </DIAG-CODED-TYPE>\n");
    if let Some(radix) = dop.display_radix {
        let _ = writeln!(
            out,
            "              <PHYSICAL-TYPE BASE-DATA-TYPE=\"{}\" DISPLAY-RADIX=\"{radix}\"/>",
            dop.phys_base_type
        );
    } else {
        let _ = writeln!(
            out,
            "              <PHYSICAL-TYPE BASE-DATA-TYPE=\"{}\"/>",
            dop.phys_base_type
        );
    }
    if let Some(unit_id) = &dop.unit_id {
        let _ = writeln!(
            out,
            "              <UNIT-REF ID-REF=\"{}\"/>",
            esc_attr(unit_id)
        );
    }
    if dop.phys_min.is_some() || dop.phys_max.is_some() {
        out.push_str("              <PHYS-CONSTR>\n");
        out.push_str("                <SCALE-CONSTRS>\n");
        out.push_str("                  <SCALE-CONSTR VALIDITY=\"VALID\">\n");
        if let Some(lo) = &dop.phys_min {
            let _ = writeln!(
                out,
                "                    <LOWER-LIMIT INTERVAL-TYPE=\"CLOSED\">{}</LOWER-LIMIT>",
                esc_text(lo)
            );
        }
        if let Some(hi) = &dop.phys_max {
            let _ = writeln!(
                out,
                "                    <UPPER-LIMIT INTERVAL-TYPE=\"CLOSED\">{}</UPPER-LIMIT>",
                esc_text(hi)
            );
        }
        out.push_str("                  </SCALE-CONSTR>\n");
        out.push_str("                </SCALE-CONSTRS>\n");
        out.push_str("              </PHYS-CONSTR>\n");
    }
    out.push_str("            </DATA-OBJECT-PROP>\n");
}

fn emit_compu_method(out: &mut String, compu: &OdxCompuMethod) {
    out.push_str("              <COMPU-METHOD>\n");
    let cat = if compu.category.is_empty() {
        "IDENTICAL"
    } else {
        compu.category.as_str()
    };
    let _ = writeln!(
        out,
        "                <CATEGORY>{}</CATEGORY>",
        esc_text(cat)
    );
    if cat != "IDENTICAL" && !compu.scales.is_empty() {
        out.push_str("                <COMPU-INTERNAL-TO-PHYS>\n");
        out.push_str("                  <COMPU-SCALES>\n");
        for scale in &compu.scales {
            out.push_str("                    <COMPU-SCALE>\n");
            if let Some(lbl) = &scale.short_label {
                let _ = writeln!(
                    out,
                    "                      <SHORT-LABEL>{}</SHORT-LABEL>",
                    esc_text(lbl)
                );
            }
            if let Some(lo) = &scale.lower_limit {
                let _ = writeln!(
                    out,
                    "                      <LOWER-LIMIT INTERVAL-TYPE=\"CLOSED\">{}</LOWER-LIMIT>",
                    esc_text(lo)
                );
            }
            if let Some(hi) = &scale.upper_limit {
                let _ = writeln!(
                    out,
                    "                      <UPPER-LIMIT INTERVAL-TYPE=\"CLOSED\">{}</UPPER-LIMIT>",
                    esc_text(hi)
                );
            }
            if let Some(vt) = &scale.const_text {
                let _ = writeln!(
                    out,
                    "                      <COMPU-CONST><VT>{}</VT></COMPU-CONST>",
                    esc_text(vt)
                );
            } else if !scale.numerator.is_empty() {
                out.push_str("                      <COMPU-RATIONAL-COEFFS>\n");
                out.push_str("                        <COMPU-NUMERATOR>\n");
                for v in &scale.numerator {
                    let _ = writeln!(out, "                          <V>{}</V>", esc_text(v));
                }
                out.push_str("                        </COMPU-NUMERATOR>\n");
                if !scale.denominator.is_empty() {
                    out.push_str("                        <COMPU-DENOMINATOR>\n");
                    for v in &scale.denominator {
                        let _ = writeln!(out, "                          <V>{}</V>", esc_text(v));
                    }
                    out.push_str("                        </COMPU-DENOMINATOR>\n");
                }
                out.push_str("                      </COMPU-RATIONAL-COEFFS>\n");
            }
            out.push_str("                    </COMPU-SCALE>\n");
        }
        out.push_str("                  </COMPU-SCALES>\n");
        out.push_str("                </COMPU-INTERNAL-TO-PHYS>\n");
    }
    out.push_str("              </COMPU-METHOD>\n");
}

fn emit_service(out: &mut String, ids: &mut IdRegistry, svc: &ServiceSpec) {
    let _ = writeln!(
        out,
        "          <DIAG-SERVICE ID=\"{}\" SEMANTIC=\"{}\" ADDRESSING=\"{}\" TRANSMISSION-MODE=\"SEND-AND-RECEIVE\">",
        esc_attr(&svc.id),
        esc_attr(svc.semantic),
        esc_attr(svc.addressing)
    );
    let _ = writeln!(
        out,
        "            <SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&svc.short_name)
    );
    let _ = writeln!(
        out,
        "            <LONG-NAME>{}</LONG-NAME>",
        esc_text(&svc.long_name)
    );
    if !svc.sdgs.is_empty() {
        let sdgc_id = ids.alloc("SDGC", &svc.short_name);
        out.push_str("            <SDGS>\n");
        out.push_str("              <SDG SI=\"ServiceMetadata\">\n");
        let _ = writeln!(
            out,
            "                <SDG-CAPTION ID=\"{}\"><SHORT-NAME>ServiceMetadata</SHORT-NAME></SDG-CAPTION>",
            esc_attr(&sdgc_id)
        );
        for (k, v) in &svc.sdgs {
            let _ = writeln!(
                out,
                "                <SD SI=\"{}\">{}</SD>",
                esc_attr(k),
                esc_text(v)
            );
        }
        out.push_str("              </SDG>\n");
        out.push_str("            </SDGS>\n");
    }
    out.push_str("            <FUNCT-CLASS-REFS>\n");
    let _ = writeln!(
        out,
        "              <FUNCT-CLASS-REF ID-REF=\"{}\"/>",
        esc_attr(&svc.funct_class_id)
    );
    out.push_str("            </FUNCT-CLASS-REFS>\n");
    if !svc.precondition_state_ids.is_empty() {
        out.push_str("            <PRE-CONDITION-STATE-REFS>\n");
        for sid in &svc.precondition_state_ids {
            let _ = writeln!(
                out,
                "              <PRE-CONDITION-STATE-REF ID-REF=\"{}\"/>",
                esc_attr(sid)
            );
        }
        out.push_str("            </PRE-CONDITION-STATE-REFS>\n");
    }
    if !svc.state_transition_ids.is_empty() {
        out.push_str("            <STATE-TRANSITION-REFS>\n");
        for tid in &svc.state_transition_ids {
            let _ = writeln!(
                out,
                "              <STATE-TRANSITION-REF ID-REF=\"{}\"/>",
                esc_attr(tid)
            );
        }
        out.push_str("            </STATE-TRANSITION-REFS>\n");
    }
    let _ = writeln!(
        out,
        "            <REQUEST-REF ID-REF=\"{}\"/>",
        esc_attr(&svc.request_id)
    );
    out.push_str("            <POS-RESPONSE-REFS>\n");
    let _ = writeln!(
        out,
        "              <POS-RESPONSE-REF ID-REF=\"{}\"/>",
        esc_attr(&svc.pos_response_id)
    );
    out.push_str("            </POS-RESPONSE-REFS>\n");
    out.push_str("            <NEG-RESPONSE-REFS>\n");
    let _ = writeln!(
        out,
        "              <NEG-RESPONSE-REF ID-REF=\"{}\"/>",
        esc_attr(&svc.neg_response_id)
    );
    out.push_str("            </NEG-RESPONSE-REFS>\n");
    if let Some(param_sn) = svc.pos_response_suppressable_param {
        out.push_str("            <POS-RESPONSE-SUPPRESSABLE>\n");
        out.push_str("              <BIT-MASK>80</BIT-MASK>\n");
        let _ = writeln!(
            out,
            "              <CODED-CONST-SNREF SHORT-NAME=\"{}\"/>",
            esc_attr(param_sn)
        );
        out.push_str("            </POS-RESPONSE-SUPPRESSABLE>\n");
    }
    out.push_str("          </DIAG-SERVICE>\n");
}

fn emit_message(out: &mut String, tag: &str, msg: &MessageSpec) {
    let _ = writeln!(out, "          <{tag} ID=\"{}\">", esc_attr(&msg.id));
    let _ = writeln!(
        out,
        "            <SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&msg.short_name)
    );
    if let Some(long_name) = &msg.long_name {
        let _ = writeln!(
            out,
            "            <LONG-NAME>{}</LONG-NAME>",
            esc_text(long_name)
        );
    }
    if !msg.params.is_empty() {
        out.push_str("            <PARAMS>\n");
        for p in &msg.params {
            emit_param(out, 14, p);
        }
        out.push_str("            </PARAMS>\n");
    }
    let _ = writeln!(out, "          </{tag}>");
}

fn emit_param(out: &mut String, indent: usize, p: &ParamSpec) {
    let pad = " ".repeat(indent);
    let pad2 = " ".repeat(indent + 2);
    let pad4 = " ".repeat(indent + 4);
    let (xsi_type, semantic) = match &p.kind {
        ParamKind::CodedConst { .. } => {
            if matches!(p.short_name.as_str(), "SID_RQ" | "SID_PR" | "SID_NR") {
                ("CODED-CONST", "SERVICE-ID")
            } else if p.short_name == "DataIdentifier" || p.short_name == "RoutineIdentifier" {
                ("CODED-CONST", "ID")
            } else {
                ("CODED-CONST", "SUBFUNCTION")
            }
        }
        ParamKind::Value { .. } => ("VALUE", "DATA"),
        ParamKind::NrcConst { .. } => ("NRC-CONST", "NRC"),
    };

    let _ = writeln!(
        out,
        "{pad}<PARAM xsi:type=\"{xsi_type}\" SEMANTIC=\"{semantic}\">"
    );
    let _ = writeln!(
        out,
        "{pad2}<SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&sanitize_short_name(&p.short_name))
    );
    if let Some(long_name) = &p.long_name {
        let _ = writeln!(out, "{pad2}<LONG-NAME>{}</LONG-NAME>", esc_text(long_name));
    }
    if let Some(pos) = p.byte_position {
        let _ = writeln!(out, "{pad2}<BYTE-POSITION>{pos}</BYTE-POSITION>");
    }
    match &p.kind {
        ParamKind::CodedConst {
            bit_length,
            coded_value,
        } => {
            let _ = writeln!(
                out,
                "{pad2}<DIAG-CODED-TYPE xsi:type=\"STANDARD-LENGTH-TYPE\" BASE-DATA-TYPE=\"A_UINT32\" IS-HIGHLOW-BYTE-ORDER=\"true\">"
            );
            let _ = writeln!(out, "{pad4}<BIT-LENGTH>{bit_length}</BIT-LENGTH>");
            let _ = writeln!(out, "{pad2}</DIAG-CODED-TYPE>");
            let _ = writeln!(out, "{pad2}<CODED-VALUE>{coded_value}</CODED-VALUE>");
        }
        ParamKind::Value { dop_id } => {
            let _ = writeln!(out, "{pad2}<DOP-REF ID-REF=\"{}\"/>", esc_attr(dop_id));
        }
        ParamKind::NrcConst { nrcs } => {
            let _ = writeln!(
                out,
                "{pad2}<DIAG-CODED-TYPE xsi:type=\"STANDARD-LENGTH-TYPE\" BASE-DATA-TYPE=\"A_UINT32\" IS-HIGHLOW-BYTE-ORDER=\"true\">"
            );
            let _ = writeln!(out, "{pad4}<BIT-LENGTH>8</BIT-LENGTH>");
            let _ = writeln!(out, "{pad2}</DIAG-CODED-TYPE>");
            let _ = writeln!(out, "{pad2}<CODED-VALUES>");
            for nrc in *nrcs {
                let _ = writeln!(out, "{pad4}<CODED-VALUE>{nrc}</CODED-VALUE>");
            }
            let _ = writeln!(out, "{pad2}</CODED-VALUES>");
        }
    }
    let _ = writeln!(out, "{pad}</PARAM>");
}

fn emit_state_chart(out: &mut String, chart: &StateChartSpec) {
    let _ = writeln!(
        out,
        "          <STATE-CHART ID=\"{}\">",
        esc_attr(&chart.id)
    );
    let _ = writeln!(
        out,
        "            <SHORT-NAME>{}</SHORT-NAME>",
        esc_text(&chart.short_name)
    );
    let _ = writeln!(
        out,
        "            <SEMANTIC>{}</SEMANTIC>",
        esc_text(chart.semantic)
    );
    if !chart.transitions.is_empty() {
        out.push_str("            <STATE-TRANSITIONS>\n");
        for tr in &chart.transitions {
            let _ = writeln!(
                out,
                "              <STATE-TRANSITION ID=\"{}\">",
                esc_attr(&tr.id)
            );
            let _ = writeln!(
                out,
                "                <SHORT-NAME>{}</SHORT-NAME>",
                esc_text(&tr.short_name)
            );
            let _ = writeln!(
                out,
                "                <SOURCE-SNREF SHORT-NAME=\"{}\"/>",
                esc_attr(&tr.source)
            );
            let _ = writeln!(
                out,
                "                <TARGET-SNREF SHORT-NAME=\"{}\"/>",
                esc_attr(&tr.target)
            );
            out.push_str("              </STATE-TRANSITION>\n");
        }
        out.push_str("            </STATE-TRANSITIONS>\n");
    }
    let _ = writeln!(
        out,
        "            <START-STATE-SNREF SHORT-NAME=\"{}\"/>",
        esc_attr(&chart.start_state)
    );
    if !chart.states.is_empty() {
        out.push_str("            <STATES>\n");
        for st in &chart.states {
            let _ = writeln!(out, "              <STATE ID=\"{}\">", esc_attr(&st.id));
            let _ = writeln!(
                out,
                "                <SHORT-NAME>{}</SHORT-NAME>",
                esc_text(&st.short_name)
            );
            let _ = writeln!(
                out,
                "                <LONG-NAME>{}</LONG-NAME>",
                esc_text(&st.long_name)
            );
            out.push_str("              </STATE>\n");
        }
        out.push_str("            </STATES>\n");
    }
    out.push_str("          </STATE-CHART>\n");
}

fn classify_odx_types(
    data_type: &str,
    byte_length: u16,
    compu: &OdxCompuMethod,
) -> (&'static str, &'static str, Option<&'static str>) {
    let upper = data_type.trim().to_ascii_uppercase();
    let has_linear = matches!(compu.category.as_str(), "LINEAR" | "SCALE-LINEAR");
    let has_texttable = compu.category == "TEXTTABLE";

    let diag = match upper.as_str() {
        "BOOLEAN" | "UINT8" | "UINT16" | "UINT32" => "A_UINT32",
        "SINT8" | "SINT16" | "SINT32" => "A_INT32",
        "FLOAT32" => "A_FLOAT32",
        "FLOAT64" => "A_FLOAT64",
        "UINT8_N" if (has_linear || has_texttable) && matches!(byte_length, 1 | 2 | 4) => {
            "A_UINT32"
        }
        _ => "A_BYTEFIELD",
    };

    let (phys, radix) = if has_texttable {
        ("A_UNICODE2STRING", None)
    } else if has_linear {
        ("A_FLOAT64", None)
    } else {
        match diag {
            "A_UINT32" => ("A_UINT32", Some("DEC")),
            "A_INT32" => ("A_INT32", Some("DEC")),
            "A_FLOAT32" => ("A_FLOAT32", None),
            "A_FLOAT64" => ("A_FLOAT64", None),
            _ => ("A_BYTEFIELD", None),
        }
    };

    (diag, phys, radix)
}

fn unique_param_name(raw: &str, used: &mut BTreeSet<String>) -> String {
    let base = sanitize_short_name(raw);
    if used.insert(base.clone()) {
        return base;
    }
    let mut idx = 2u32;
    loop {
        let candidate = format!("{base}_{idx}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        idx = idx.saturating_add(1);
    }
}

pub(super) fn sanitize_short_name(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    while out.ends_with('_') && out.len() > 1 {
        out.pop();
    }
    if out.is_empty() || out.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        format!("N_{out}")
    } else {
        out
    }
}

fn esc_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

fn esc_attr(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

#[test]
fn freeze_frame_signals_reuse_all_dops_at_did_offsets() {
    check_freeze_frame_positions(3, "3");
    check_freeze_frame_positions(6, "6");
}

#[test]
fn freeze_frame_short_dem_length_does_not_overlap_next_did() {
    check_freeze_frame_positions(1, "3");
}

#[cfg(test)]
fn check_freeze_frame_positions(declared: u16, next: &str) {
    use super::extract::{OdxDem, OdxFreezeFrameDid};
    let signal = |name: &str, byte_offset| OdxDidSignal {
        short_name: name.into(),
        byte_offset,
        byte_length: 1,
        bit_length: 8,
        data_type: "UINT8".into(),
        endianness: "LITTLE_ENDIAN".into(),
        compu: OdxCompuMethod::identical(),
        unit: None,
        phys_min: None,
        phys_max: None,
    };
    let model = OdxModel {
        dids: vec![OdxDid {
            id: 123,
            short_name: "Pair".into(),
            built_in: false,
            readable: true,
            writable: false,
            read_sessions: vec![],
            read_security: vec![],
            write_sessions: vec![],
            write_security: vec![],
            signals: vec![signal("First", 0), signal("Second", 2)],
        }],
        dem: Some(OdxDem {
            status_availability_mask: 255,
            max_primary_entries: None,
            aging_requires_tested_cycle: false,
            aging_requires_not_failed_cycle: false,
            dtcs: vec![OdxDtc {
                event_id: 1,
                event_name: "Fault".into(),
                dtc_code: 1234,
                priority: None,
                confirmation_threshold: 1,
                storage_strategy: String::new(),
                operation_cycle_id: None,
                operation_cycle_name: None,
                aging_threshold: None,
                aging_cycle_name: None,
                freeze_frame_records: vec![1],
                freeze_frame_dids: vec![
                    OdxFreezeFrameDid {
                        did: 123,
                        short_name: "Pair".into(),
                        byte_length: declared,
                    },
                    OdxFreezeFrameDid {
                        did: 124,
                        short_name: "Raw".into(),
                        byte_length: 1,
                    },
                ],
            }],
        }),
        ..Default::default()
    };
    let (xml, _) = emit_odx_d(&model);
    let doc = roxmltree::Document::parse(&xml).unwrap();
    let env = doc
        .descendants()
        .find(|n| n.has_tag_name("ENV-DATA"))
        .unwrap();
    let positions: Vec<_> = env
        .descendants()
        .filter(|n| n.has_tag_name("BYTE-POSITION"))
        .filter_map(|n| n.text())
        .collect();
    assert_eq!(positions, ["0", "2", next]);
    let refs: BTreeSet<_> = env
        .descendants()
        .filter(|n| n.has_tag_name("DOP-REF"))
        .filter_map(|n| n.attribute("ID-REF"))
        .collect();
    assert_eq!(refs.len(), 3);
}
