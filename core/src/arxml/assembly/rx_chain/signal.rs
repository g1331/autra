use super::super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ScalarTypeInfo {
    pub native: &'static str,
    pub bits: u16,
    pub signed: bool,
    pub encoding: &'static str,
    pub base_name: &'static str,
    pub app_name: &'static str,
    pub interface_name: &'static str,
}

impl ScalarTypeInfo {
    pub(super) fn from_native(native: &str) -> Option<Self> {
        match native {
            "boolean" => Some(Self {
                native: "boolean",
                bits: 1,
                signed: false,
                encoding: "BOOLEAN",
                base_name: "Base_boolean",
                app_name: "ApplicationBoolean",
                interface_name: "BooleanInterface",
            }),
            "uint8" => Some(Self {
                native: "uint8",
                bits: 8,
                signed: false,
                encoding: "NONE",
                base_name: "Base_uint8",
                app_name: "ApplicationUint8",
                interface_name: "Uint8Interface",
            }),
            "uint16" => Some(Self {
                native: "uint16",
                bits: 16,
                signed: false,
                encoding: "NONE",
                base_name: "Base_uint16",
                app_name: "ApplicationUint16",
                interface_name: "Uint16Interface",
            }),
            "uint32" => Some(Self {
                native: "uint32",
                bits: 32,
                signed: false,
                encoding: "NONE",
                base_name: "Base_uint32",
                app_name: "ApplicationUint32",
                interface_name: "Uint32Interface",
            }),
            "sint8" => Some(Self {
                native: "sint8",
                bits: 8,
                signed: true,
                encoding: "2C",
                base_name: "Base_sint8",
                app_name: "ApplicationSint8",
                interface_name: "Sint8Interface",
            }),
            "sint16" => Some(Self {
                native: "sint16",
                bits: 16,
                signed: true,
                encoding: "2C",
                base_name: "Base_sint16",
                app_name: "ApplicationSint16",
                interface_name: "Sint16Interface",
            }),
            "sint32" => Some(Self {
                native: "sint32",
                bits: 32,
                signed: true,
                encoding: "2C",
                base_name: "Base_sint32",
                app_name: "ApplicationSint32",
                interface_name: "Sint32Interface",
            }),
            "float32" => Some(Self {
                native: "float32",
                bits: 32,
                signed: false,
                encoding: "IEEE754",
                base_name: "Base_float32",
                app_name: "ApplicationFloat32",
                interface_name: "Float32Interface",
            }),
            _ => None,
        }
    }

    pub(super) fn from_com_type(raw: &str) -> Option<Self> {
        Self::from_native(&raw.to_ascii_lowercase())
    }

    pub(super) fn from_base_node(node: Node<'_, '_>) -> Option<Self> {
        let native = child_text(node, "NATIVE-DECLARATION")?;
        let info = Self::from_native(&native)?;
        let expected_size = if info.native == "boolean" {
            "8".to_owned()
        } else {
            info.bits.to_string()
        };
        (child_text(node, "CATEGORY").as_deref() == Some("FIXED_LENGTH")
            && child_text(node, "BASE-TYPE-SIZE").as_deref() == Some(expected_size.as_str())
            && child_text(node, "BASE-TYPE-ENCODING").as_deref() == Some(info.encoding))
        .then_some(info)
    }

    pub(super) fn accepts_width(self, bit_length: u16) -> bool {
        match self.native {
            "boolean" | "float32" => bit_length == self.bits,
            _ => (1..=self.bits).contains(&bit_length),
        }
    }

    pub(super) fn accepts_constant(self, text: &str, bit_length: u16) -> bool {
        let trimmed = text.trim();
        match self.native {
            "boolean" => matches!(trimmed, "true" | "1" | "false" | "0"),
            "float32" => trimmed.parse::<f32>().is_ok_and(f32::is_finite),
            _ => {
                let Ok(value) = crate::definitions::integer(trimmed) else {
                    return false;
                };
                let Ok(value) = i64::try_from(value) else {
                    return false;
                };
                let upper = 1i64 << (bit_length - u16::from(self.signed));
                let lower = if self.signed { -upper } else { 0 };
                (lower..upper).contains(&value)
            }
        }
    }

    pub(super) fn storage_bits(self) -> u16 {
        if self.native == "boolean" {
            8
        } else {
            self.bits
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(super) struct PhysicalScaling {
    pub factor: Option<f64>,
    pub offset: Option<f64>,
    pub unit: Option<String>,
    pub explicit_compu: bool,
    pub explicit_unit: bool,
    pub compu_method_path: Option<String>,
    pub non_linear: bool,
}

#[derive(Clone, Debug)]
pub(super) struct ResolvedRxSignal {
    pub summary: RxChainSignalSummary,
    pub com_signal_file: usize,
    pub system_signal_file: usize,
    pub scalar_type: ScalarTypeInfo,
    pub bit_length: u16,
    pub timeout_ms: u32,
    pub initial_value: String,
    pub scaling: PhysicalScaling,
    pub existing_readers: Vec<(String, String)>,
    pub com_user_signal: Option<(usize, String)>,
}

#[derive(Clone, Debug)]
pub(super) struct ResolvedInterface {
    pub interface_file: usize,
    pub interface_path: String,
    pub data_element_path: String,
    pub app_type_path: String,
    pub mapping_set_path: Option<(usize, String)>,
}

fn blocker(code: &str, object_path: impl Into<String>, reason: LocalizedText) -> RxChainBlocker {
    RxChainBlocker {
        code: code.into(),
        object_path: object_path.into(),
        reason,
    }
}

fn descendant_text(node: Node<'_, '_>, tag: &str) -> Option<String> {
    node.descendants()
        .find(|n| n.has_tag_name(tag))
        .and_then(|n| n.text())
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn is_zero_seconds(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    if let Ok(v) = trimmed.parse::<f64>() {
        return v.is_finite() && v == 0.0;
    }
    false
}

pub(super) fn format_seconds(ms: u32) -> String {
    if ms == 0 {
        return "0".into();
    }
    if ms.is_multiple_of(1000) {
        return (ms / 1000).to_string();
    }
    let whole = ms / 1000;
    let frac = format!("{:03}", ms % 1000);
    format!("{whole}.{}", frac.trim_end_matches('0'))
}

fn parse_timeout_ms(raw: Option<&str>) -> Option<u32> {
    match raw {
        None => Some(0),
        Some(text) if is_zero_seconds(text) => Some(0),
        Some(text) => crate::integration::milliseconds(text.trim()),
    }
}

fn resolve_unit_display(index: &XmlIndex<'_>, unit_ref_path: &str) -> Option<String> {
    let trimmed = unit_ref_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    index
        .get(trimmed)
        .and_then(|(_, node)| {
            child_text(node, "DISPLAY-NAME").or_else(|| child_text(node, "SHORT-NAME"))
        })
        .or_else(|| trimmed.rsplit('/').next().map(str::to_owned))
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn extract_dbc_source_scaling(node: Node<'_, '_>) -> (Option<f64>, Option<f64>, Option<String>) {
    let mut factor = None;
    let mut offset = None;
    let mut unit = None;
    for sdg in node
        .descendants()
        .filter(|n| n.has_tag_name("SDG") && n.attribute("GID") == Some("DbcSource"))
    {
        for sd in sdg.descendants().filter(|n| n.has_tag_name("SD")) {
            let Some(gid) = sd.attribute("GID") else {
                continue;
            };
            let raw = sd.text().unwrap_or("").trim();
            match gid {
                "factor" => {
                    if let Ok(v) = raw.parse::<f64>()
                        && v.is_finite()
                    {
                        factor = Some(v);
                    }
                }
                "offset" => {
                    if let Ok(v) = raw.parse::<f64>()
                        && v.is_finite()
                    {
                        offset = Some(v);
                    }
                }
                "unit" if !raw.is_empty() => {
                    unit = Some(raw.to_owned());
                }
                _ => {}
            }
        }
    }
    (factor, offset, unit)
}

fn extract_compu_and_unit_from_nodes(
    index: &XmlIndex<'_>,
    nodes: &[Node<'_, '_>],
) -> PhysicalScaling {
    let mut out = PhysicalScaling::default();

    // 1. Explicit AUTOSAR COMPU-METHOD-REF / UNIT-REF
    for &node in nodes {
        if out.compu_method_path.is_none()
            && let Some(compu_path) = descendant_text(node, "COMPU-METHOD-REF")
        {
            out.explicit_compu = true;
            out.compu_method_path = Some(compu_path.clone());
            if let Some((_, compu)) = index.get(&compu_path) {
                if let Some(unit_ref) = descendant_text(compu, "UNIT-REF") {
                    out.explicit_unit = true;
                    out.unit = resolve_unit_display(index, &unit_ref);
                }
                let category = child_text(compu, "CATEGORY");
                let coeffs = compu
                    .descendants()
                    .find(|n| n.has_tag_name("COMPU-INTERNAL-TO-PHYS"))
                    .and_then(|dir| {
                        dir.descendants()
                            .find(|n| n.has_tag_name("COMPU-RATIONAL-COEFFS"))
                    })
                    .or_else(|| {
                        compu
                            .descendants()
                            .find(|n| n.has_tag_name("COMPU-RATIONAL-COEFFS"))
                    });
                if let Some(coeffs) = coeffs {
                    let nums: Vec<f64> = coeffs
                        .children()
                        .find(|c| c.has_tag_name("COMPU-NUMERATOR"))
                        .into_iter()
                        .flat_map(|c| c.children())
                        .filter(|v| v.has_tag_name("V"))
                        .filter_map(|v| v.text().and_then(|t| t.trim().parse::<f64>().ok()))
                        .filter(|v| v.is_finite())
                        .collect();
                    let dens: Vec<f64> = coeffs
                        .children()
                        .find(|c| c.has_tag_name("COMPU-DENOMINATOR"))
                        .into_iter()
                        .flat_map(|c| c.children())
                        .filter(|v| v.has_tag_name("V"))
                        .filter_map(|v| v.text().and_then(|t| t.trim().parse::<f64>().ok()))
                        .filter(|v| v.is_finite())
                        .collect();
                    let denom = dens.first().copied().unwrap_or(1.0);
                    if denom.abs() > f64::EPSILON {
                        if let Some(&n0) = nums.first() {
                            out.offset = Some(n0 / denom);
                        }
                        if let Some(&n1) = nums.get(1) {
                            out.factor = Some(n1 / denom);
                        }
                    }
                } else if category.as_deref() == Some("IDENTICAL") {
                    out.factor = Some(1.0);
                    out.offset = Some(0.0);
                } else {
                    out.non_linear = true;
                }
            } else {
                out.non_linear = true;
            }
        }
        if out.unit.is_none()
            && let Some(unit_ref) = descendant_text(node, "UNIT-REF")
        {
            out.explicit_unit = true;
            out.unit = resolve_unit_display(index, &unit_ref);
        }
    }

    // 2. Fallback to DbcSource provenance metadata when COMPU-METHOD / UNIT is absent.
    if !out.explicit_compu && !out.explicit_unit {
        for &node in nodes {
            let (f, o, u) = extract_dbc_source_scaling(node);
            if f.is_some() || o.is_some() || u.is_some() {
                out.factor = f;
                out.offset = o;
                out.unit = u;
                break;
            }
        }
    }

    out
}

fn approx_eq(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
}

pub(super) fn resolve_rx_signal(
    index: &XmlIndex<'_>,
    com_signal_path: &str,
) -> std::result::Result<ResolvedRxSignal, RxChainBlocker> {
    let trimmed = com_signal_path.trim();
    let Some((com_signal_file, com_sig_node)) = index.get(trimmed) else {
        return Err(blocker(
            "SIGNAL_NOT_FOUND",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_not_found", "path" => trimmed),
        ));
    };
    if !com_sig_node.has_tag_name("ECUC-CONTAINER-VALUE") {
        return Err(blocker(
            "SIGNAL_NOT_FOUND",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_not_found", "path" => trimmed),
        ));
    }
    let tail = def_tail(com_sig_node);
    if matches!(tail.as_str(), "ComSignalGroup" | "ComGroupSignal") {
        return Err(blocker(
            "SIGNAL_GROUP_UNSUPPORTED",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_group_unsupported", "path" => trimmed),
        ));
    }
    if tail != "ComSignal" {
        return Err(blocker(
            "SIGNAL_NOT_FOUND",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_not_found", "path" => trimmed),
        ));
    }

    let sys_refs = ref_values(com_sig_node, "ComSystemTemplateSystemSignalRef");
    if sys_refs.len() != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => trimmed),
        ));
    }
    let signal_mapping_path = sys_refs[0].to_owned();
    let Some((_, sig_map_node)) = index.get(&signal_mapping_path) else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => trimmed),
        ));
    };
    if !sig_map_node.has_tag_name("I-SIGNAL-TO-I-PDU-MAPPING") {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &signal_mapping_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &signal_mapping_path),
        ));
    }
    if child_text(sig_map_node, "I-SIGNAL-GROUP-REF").is_some() {
        return Err(blocker(
            "SIGNAL_GROUP_UNSUPPORTED",
            &signal_mapping_path,
            crate::product_message!("backend.assembly.rx_chain.signal_group_unsupported", "path" => &signal_mapping_path),
        ));
    }
    // Verify unique ComSignal referencing this I-SIGNAL-TO-I-PDU-MAPPING.
    let sibling_com_signals = index
        .containers("ComSignal")
        .iter()
        .filter(|&&(_, n)| {
            ref_value(n, "ComSystemTemplateSystemSignalRef") == Some(signal_mapping_path.as_str())
        })
        .count();
    if sibling_com_signals != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => trimmed),
        ));
    }

    let Some(i_signal_path) = child_text(sig_map_node, "I-SIGNAL-REF") else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &signal_mapping_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &signal_mapping_path),
        ));
    };
    let Some((_, i_signal_node)) = index.get(&i_signal_path) else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &i_signal_path),
        ));
    };
    if !i_signal_node.has_tag_name("I-SIGNAL") {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &i_signal_path),
        ));
    }
    if i_signal_node.descendants().any(|n| {
        matches!(
            n.tag_name().name(),
            "DATA-TRANSFORMATIONS" | "DATA-TRANSFORMATION-REF-CONDITIONAL"
        )
    }) {
        return Err(blocker(
            "SIGNAL_TRANSFORMER_UNSUPPORTED",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.transformer_unsupported", "path" => &i_signal_path),
        ));
    }
    if index.by_tag("I-SIGNAL-GROUP").iter().any(|&(_, grp)| {
        grp.descendants().any(|n| {
            n.has_tag_name("I-SIGNAL-REF")
                && n.text().map(str::trim) == Some(i_signal_path.as_str())
        })
    }) {
        return Err(blocker(
            "SIGNAL_GROUP_UNSUPPORTED",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_group_unsupported", "path" => &i_signal_path),
        ));
    }
    // Verify unique I-SIGNAL-TO-I-PDU-MAPPING referencing this I-SIGNAL.
    let mappings_for_isig = index
        .by_tag("I-SIGNAL-TO-I-PDU-MAPPING")
        .iter()
        .filter(|&&(_, m)| child_text(m, "I-SIGNAL-REF").as_deref() == Some(i_signal_path.as_str()))
        .count();
    if mappings_for_isig != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &i_signal_path),
        ));
    }

    let Some(system_signal_path) = child_text(i_signal_node, "SYSTEM-SIGNAL-REF") else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &i_signal_path),
        ));
    };
    let Some((system_signal_file, system_signal_node)) = index.get(&system_signal_path) else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &system_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &system_signal_path),
        ));
    };
    if !system_signal_node.has_tag_name("SYSTEM-SIGNAL") {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &system_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &system_signal_path),
        ));
    }
    let isigs_for_sys = index
        .by_tag("I-SIGNAL")
        .iter()
        .filter(|&&(_, s)| {
            child_text(s, "SYSTEM-SIGNAL-REF").as_deref() == Some(system_signal_path.as_str())
        })
        .count();
    if isigs_for_sys != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &system_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &system_signal_path),
        ));
    }

    // Check ComIPdu membership and RECEIVE direction.
    let com_pdus: Vec<_> = index
        .containers("ComIPdu")
        .iter()
        .copied()
        .filter(|&(_, pdu)| ref_values(pdu, "ComIPduSignalRef").contains(&trimmed))
        .collect();
    if com_pdus.len() != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => trimmed),
        ));
    }
    let (_, com_pdu_node) = com_pdus[0];
    let com_pdu_path = path_of(com_pdu_node);
    if param_value(com_pdu_node, "ComIPduDirection") != Some("RECEIVE") {
        return Err(blocker(
            "SIGNAL_DIRECTION_NOT_RX",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.direction_not_rx", "path" => trimmed),
        ));
    }

    // Check ComRxDataTimeoutAction and ComTimeout (matches signals.rs:853-868).
    let timeout_action = param_value(com_sig_node, "ComRxDataTimeoutAction");
    if !matches!(timeout_action, None | Some("NONE")) {
        return Err(blocker(
            "RX_TIMEOUT_ACTION_UNSUPPORTED",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.timeout_action_unsupported", "path" => trimmed),
        ));
    }
    let Some(timeout_ms) = parse_timeout_ms(param_value(com_sig_node, "ComTimeout")) else {
        return Err(blocker(
            "RX_TIMEOUT_INVALID",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.timeout_invalid", "path" => trimmed),
        ));
    };

    // Walk I-SIGNAL-I-PDU -> CAN-FRAME -> CAN-FRAME-TRIGGERING -> CAN-PHYSICAL-CHANNEL -> CAN-CLUSTER.
    let Some(system_pdu_node) = sig_map_node
        .ancestors()
        .find(|n| n.has_tag_name("I-SIGNAL-I-PDU"))
    else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &signal_mapping_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &signal_mapping_path),
        ));
    };
    let system_pdu_path = path_of(system_pdu_node);

    let frame_maps: Vec<_> = index
        .by_tag("PDU-TO-FRAME-MAPPING")
        .iter()
        .copied()
        .filter(|&(_, m)| child_text(m, "PDU-REF").as_deref() == Some(system_pdu_path.as_str()))
        .collect();
    if frame_maps.len() != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &system_pdu_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &system_pdu_path),
        ));
    }
    let Some(frame_node) = frame_maps[0]
        .1
        .ancestors()
        .find(|n| n.has_tag_name("CAN-FRAME"))
    else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &system_pdu_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &system_pdu_path),
        ));
    };
    let frame_path = path_of(frame_node);

    let triggers: Vec<_> = index
        .by_tag("CAN-FRAME-TRIGGERING")
        .iter()
        .copied()
        .filter(|&(_, t)| child_text(t, "FRAME-REF").as_deref() == Some(frame_path.as_str()))
        .collect();
    if triggers.len() != 1 {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &frame_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &frame_path),
        ));
    }
    let trigger_node = triggers[0].1;
    let frame_trigger_path = path_of(trigger_node);
    let Some(phys_channel_node) = trigger_node
        .ancestors()
        .find(|n| n.has_tag_name("CAN-PHYSICAL-CHANNEL"))
    else {
        return Err(blocker(
            "SIGNAL_MAPPING_AMBIGUOUS",
            &frame_trigger_path,
            crate::product_message!("backend.assembly.rx_chain.signal_mapping_ambiguous", "path" => &frame_trigger_path),
        ));
    };
    let physical_channel_path = path_of(phys_channel_node);
    let cluster_path = phys_channel_node
        .ancestors()
        .find(|n| n.has_tag_name("CAN-CLUSTER"))
        .map(path_of)
        .unwrap_or_default();

    // Check scalar type, bit width, and initial value.
    let com_sig_type = param_value(com_sig_node, "ComSignalType").unwrap_or("");
    let Some(com_scalar) = ScalarTypeInfo::from_com_type(com_sig_type) else {
        return Err(blocker(
            "SIGNAL_TYPE_UNSUPPORTED",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_type_unsupported", "path" => trimmed),
        ));
    };
    let policy = child_text(i_signal_node, "DATA-TYPE-POLICY");
    let scalar_type = match policy.as_deref() {
        Some("NETWORK-REPRESENTATION-FROM-COM-SPEC") => com_scalar,
        None | Some("LEGACY" | "OVERRIDE") => {
            let base = descendant_text(i_signal_node, "BASE-TYPE-REF")
                .and_then(|p| index.get(&p))
                .and_then(|(_, n)| ScalarTypeInfo::from_base_node(n));
            match base {
                Some(info) if info.native == com_scalar.native => info,
                _ => {
                    return Err(blocker(
                        "SIGNAL_TYPE_UNSUPPORTED",
                        &i_signal_path,
                        crate::product_message!("backend.assembly.rx_chain.signal_type_unsupported", "path" => &i_signal_path),
                    ));
                }
            }
        }
        _ => {
            return Err(blocker(
                "SIGNAL_TYPE_UNSUPPORTED",
                &i_signal_path,
                crate::product_message!("backend.assembly.rx_chain.signal_type_unsupported", "path" => &i_signal_path),
            ));
        }
    };
    let bit_length = child_text(i_signal_node, "LENGTH")
        .as_deref()
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u16::try_from(v).ok())
        .filter(|w| scalar_type.accepts_width(*w));
    let Some(bit_length) = bit_length else {
        return Err(blocker(
            "SIGNAL_TYPE_UNSUPPORTED",
            &i_signal_path,
            crate::product_message!("backend.assembly.rx_chain.signal_type_unsupported", "path" => &i_signal_path),
        ));
    };
    let com_bit_size = param_value(com_sig_node, "ComBitSize")
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u16::try_from(v).ok());
    let bit_size_ok = match scalar_type.native {
        "float32" => com_bit_size.is_none_or(|b| b == bit_length),
        _ => com_bit_size == Some(bit_length),
    };
    if !bit_size_ok {
        return Err(blocker(
            "SIGNAL_TYPE_UNSUPPORTED",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_type_unsupported", "path" => trimmed),
        ));
    }

    let Some(initial_value) = param_value(com_sig_node, "ComSignalInitValue")
        .map(str::trim)
        .filter(|raw| scalar_type.accepts_constant(raw, bit_length))
        .map(str::to_owned)
    else {
        return Err(blocker(
            "SIGNAL_INIT_VALUE_INVALID",
            trimmed,
            crate::product_message!("backend.assembly.rx_chain.signal_init_invalid", "path" => trimmed),
        ));
    };

    let scaling = extract_compu_and_unit_from_nodes(index, &[i_signal_node, system_signal_node]);

    // Collect existing readers of this SYSTEM-SIGNAL for transparent impact reporting.
    let mut existing_readers = Vec::new();
    for &(_, map) in index.by_tag("SENDER-RECEIVER-TO-SIGNAL-MAPPING") {
        if child_text(map, "SYSTEM-SIGNAL-REF").as_deref() != Some(system_signal_path.as_str()) {
            continue;
        }
        if child_text(map, "COMMUNICATION-DIRECTION").as_deref() != Some("IN") {
            continue;
        }
        if let (Some(inst), Some(port)) = (
            descendant_text(map, "CONTEXT-COMPONENT-REF"),
            descendant_text(map, "CONTEXT-PORT-REF"),
        ) {
            existing_readers.push((inst, port));
        }
    }
    existing_readers.sort();
    existing_readers.dedup();

    let com_user_signal = index
        .containers("ComUserSignal")
        .iter()
        .copied()
        .find(|&(_, n)| {
            ref_value(n, "ComUserSystemTemplateSystemSignalRef")
                == Some(signal_mapping_path.as_str())
        })
        .map(|(f, n)| (f, path_of(n)));

    let summary = RxChainSignalSummary {
        com_signal_path: trimmed.to_owned(),
        com_pdu_path,
        system_signal_path,
        i_signal_path,
        signal_mapping_path,
        system_pdu_path,
        frame_path,
        frame_trigger_path,
        physical_channel_path,
        cluster_path,
        native_type: scalar_type.native.into(),
        bit_length,
        timeout_ms,
        initial_value: initial_value.clone(),
        scale_factor: scaling.factor,
        scale_offset: scaling.offset,
        unit: scaling.unit.clone(),
    };

    Ok(ResolvedRxSignal {
        summary,
        com_signal_file,
        system_signal_file,
        scalar_type,
        bit_length,
        timeout_ms,
        initial_value,
        scaling,
        existing_readers,
        com_user_signal,
    })
}

fn find_data_type_map<'a>(
    index: &'a XmlIndex<'a>,
    behavior: Option<Node<'a, 'a>>,
    app_type_path: &str,
) -> Option<(usize, String, String)> {
    // 1. Prefer mapping sets already referenced by the target SWC behavior.
    if let Some(beh) = behavior {
        let mut found = Vec::new();
        for r in beh
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAPPING-REF"))
            .filter_map(|n| n.text().map(str::trim))
        {
            if let Some((file, set_node)) = index.get(r) {
                for map in set_node
                    .descendants()
                    .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
                {
                    if child_text(map, "APPLICATION-DATA-TYPE-REF").as_deref()
                        == Some(app_type_path)
                        && let Some(impl_path) = child_text(map, "IMPLEMENTATION-DATA-TYPE-REF")
                    {
                        found.push((file, path_of(set_node), impl_path));
                    }
                }
            }
        }
        if found.len() == 1 {
            return found.into_iter().next();
        }
        if found.len() > 1 {
            return None;
        }
    }

    // 2. Fallback: look across all DATA-TYPE-MAPPING-SETs in the workspace.
    let mut matches = Vec::new();
    for &(file, set_node) in index.by_tag("DATA-TYPE-MAPPING-SET") {
        for map in set_node
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
        {
            if child_text(map, "APPLICATION-DATA-TYPE-REF").as_deref() == Some(app_type_path)
                && let Some(impl_path) = child_text(map, "IMPLEMENTATION-DATA-TYPE-REF")
            {
                matches.push((file, path_of(set_node), impl_path));
            }
        }
    }
    if matches.len() == 1 {
        matches.into_iter().next()
    } else {
        matches
            .into_iter()
            .find(|(_, set_path, _)| set_path == "/Types/ApplicationTypes")
    }
}

pub(super) fn check_interface_compatibility(
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
    interface_path: &str,
    behavior: Option<Node<'_, '_>>,
    report_path: &str,
) -> std::result::Result<ResolvedInterface, RxChainBlocker> {
    let Some((interface_file, iface_node)) = index.get(interface_path) else {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    };
    if !iface_node.has_tag_name("SENDER-RECEIVER-INTERFACE")
        || iface_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let elements: Vec<_> = iface_node
        .descendants()
        .filter(|n| n.has_tag_name("VARIABLE-DATA-PROTOTYPE"))
        .collect();
    if elements.len() != 1 {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let elem_node = elements[0];
    let data_element_path = path_of(elem_node);
    if descendant_text(elem_node, "SW-IMPL-POLICY").as_deref() == Some("QUEUED") {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let Some(app_type_path) = child_text(elem_node, "TYPE-TREF") else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => "missing",
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    let Some((_, app_type_node)) = index.get(&app_type_path) else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &app_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if !app_type_node.has_tag_name("APPLICATION-PRIMITIVE-DATA-TYPE")
        || child_text(app_type_node, "CATEGORY").as_deref() != Some("VALUE")
        || app_type_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => app_type_node.tag_name().name(),
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }

    let Some((set_file, set_path, impl_type_path)) =
        find_data_type_map(index, behavior, &app_type_path)
    else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &app_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    let Some((_, impl_type_node)) = index.get(&impl_type_path) else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if child_text(impl_type_node, "CATEGORY").as_deref() != Some("VALUE")
        || child_text(impl_type_node, "TYPE-EMITTER").is_some_and(|emitter| emitter != "RTE")
        || impl_type_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }
    let port_scalar = descendant_text(impl_type_node, "BASE-TYPE-REF")
        .and_then(|p| index.get(&p))
        .and_then(|(_, n)| ScalarTypeInfo::from_base_node(n));
    let Some(port_scalar) = port_scalar else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if port_scalar.native != signal.scalar_type.native
        || !port_scalar.accepts_width(signal.bit_length)
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => format!("{} ({}b)", port_scalar.native, port_scalar.bits),
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }

    // Compare physical scaling (COMPU-METHOD) and UNIT contracts.
    let port_scaling =
        extract_compu_and_unit_from_nodes(index, &[elem_node, app_type_node, impl_type_node]);
    let sig_factor = signal.scaling.factor.unwrap_or(1.0);
    let sig_offset = signal.scaling.offset.unwrap_or(0.0);
    let port_factor = port_scaling.factor.unwrap_or(1.0);
    let port_offset = port_scaling.offset.unwrap_or(0.0);

    if port_scaling.non_linear || signal.scaling.non_linear {
        if port_scaling.compu_method_path != signal.scaling.compu_method_path {
            return Err(blocker(
                "PORT_SCALING_MISMATCH",
                report_path,
                crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
            ));
        }
    } else if port_scaling.explicit_compu
        || port_scaling.factor.is_some()
        || port_scaling.offset.is_some()
    {
        if !approx_eq(port_factor, sig_factor) || !approx_eq(port_offset, sig_offset) {
            return Err(blocker(
                "PORT_SCALING_MISMATCH",
                report_path,
                crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
            ));
        }
    } else if signal.scaling.explicit_compu
        && (!approx_eq(sig_factor, 1.0) || !approx_eq(sig_offset, 0.0))
    {
        return Err(blocker(
            "PORT_SCALING_MISMATCH",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
        ));
    }

    if port_scaling.explicit_unit || port_scaling.unit.is_some() {
        if port_scaling.unit != signal.scaling.unit {
            return Err(blocker(
                "PORT_UNIT_MISMATCH",
                report_path,
                crate::product_message!(
                    "backend.assembly.rx_chain.port_unit_mismatch",
                    "path" => report_path,
                    "actual" => port_scaling.unit.as_deref().unwrap_or("none"),
                    "expected" => signal.scaling.unit.as_deref().unwrap_or("none")
                ),
            ));
        }
    } else if signal.scaling.explicit_unit && signal.scaling.unit.is_some() {
        return Err(blocker(
            "PORT_UNIT_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_unit_mismatch",
                "path" => report_path,
                "actual" => "none",
                "expected" => signal.scaling.unit.as_deref().unwrap_or("none")
            ),
        ));
    }

    Ok(ResolvedInterface {
        interface_file,
        interface_path: interface_path.to_owned(),
        data_element_path,
        app_type_path,
        mapping_set_path: Some((set_file, set_path)),
    })
}

pub(super) fn find_compatible_interface(
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
    behavior: Option<Node<'_, '_>>,
) -> Option<ResolvedInterface> {
    let mut candidates: Vec<(u8, String, ResolvedInterface)> = Vec::new();
    for (path, &(_, node)) in &index.paths {
        if !node.has_tag_name("SENDER-RECEIVER-INTERFACE") {
            continue;
        }
        if let Ok(resolved) = check_interface_compatibility(index, signal, path, behavior, path) {
            let preferred_name = format!("/Types/{}", signal.scalar_type.interface_name);
            let rank = if path == &preferred_name {
                0
            } else if path.starts_with("/Types/") {
                1
            } else {
                2
            };
            candidates.push((rank, path.clone(), resolved));
        }
    }
    candidates.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    candidates.into_iter().next().map(|(_, _, iface)| iface)
}
