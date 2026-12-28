use super::graph::Graph;
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DataPort {
    pub path: String,
    pub name: String,
    pub element: String,
    pub element_name: String,
    pub application_type: String,
    pub implementation_type: String,
    #[serde(skip)]
    pub(in crate::integration) mapping_set: String,
    pub c_type: String,
    pub read: bool,
    pub api_symbol: String,
    pub runnable: String,
    pub initial_value: i64,
    #[serde(skip)]
    pub(in crate::integration) array_initial: Vec<u8>,
    #[serde(skip)]
    pub(in crate::integration) queued_sender: bool,
    #[serde(skip)]
    pub(in crate::integration) queue_length: Option<u16>,
    #[serde(skip)]
    pub(in crate::integration) record_members: Vec<RecordMember>,
    pub handle_never_received: bool,
    pub alive_timeout_ms: Option<u32>,
}

impl DataPort {
    pub(in crate::integration) fn api_verb(&self) -> &'static str {
        if self.queued_sender {
            "Send"
        } else if self.queue_length.is_some() {
            "Receive"
        } else if self.read {
            "Read"
        } else {
            "Write"
        }
    }

    pub(in crate::integration) fn parameter_type(&self) -> String {
        if !self.record_members.is_empty() {
            return format!("{}{} *", if self.read { "" } else { "const " }, self.c_type);
        }
        match (self.read, self.array_initial.is_empty()) {
            (true, true) => format!("{} *", self.c_type),
            (false, true) => self.c_type.clone(),
            (true, false) => "uint8 *".into(),
            (false, false) => "const uint8 *".into(),
        }
    }
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct RecordMember {
    pub field: String,
    pub application_path: String,
    pub implementation_path: String,
    pub implementation_type: String,
    pub initializer: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServicePort {
    pub path: String,
    pub name: String,
    pub operation: String,
    pub operation_name: String,
    pub array_type: String,
    pub array_length: u32,
    pub runnable: String,
    pub runnable_symbol: String,
    pub client_instance: String,
    pub client_port: String,
    pub client_runnable: String,
    pub client_symbol: String,
}

/// Checked component contract, without claiming that the ECU integration
/// graph or runtime link has already passed.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentContract {
    pub component: String,
    pub instance: String,
    pub ecu: String,
    pub behavior: String,
    pub data_ports: Vec<DataPort>,
    pub service: ServicePort,
    pub timing_event: String,
    pub periodic_runnable: String,
    pub periodic_symbol: String,
    pub period_ms: u32,
}

fn reject(
    graph: &Graph,
    index: usize,
    code: &str,
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        message,
        crate::product_message!(
            "backend.integration.component.sr_cs_profile_unique_relationship_restore"
        ),
    )]
}

pub(in crate::integration) fn one(
    graph: &Graph,
    context: usize,
    values: Vec<usize>,
    code: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    if values.len() == 1 {
        Ok(values[0])
    } else {
        Err(reject(
            graph,
            context,
            code,
            crate::product_message!(
                "backend.integration.component.selected_relationship_unique_object_required"
            ),
        ))
    }
}

pub(in crate::integration) fn referenced(
    graph: &Graph,
    context: usize,
    tag: &str,
    code: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    graph.target(context, tag).ok_or_else(|| {
        reject(
            graph,
            context,
            code,
            crate::product_message!(
                "backend.integration.component.required_typed_reference_missing"
            ),
        )
    })
}

pub(in crate::integration) fn name(graph: &Graph, index: usize) -> String {
    graph.text(index, "SHORT-NAME").unwrap_or("").into()
}

pub(in crate::integration) fn c_name(value: &str) -> String {
    let mut result: String = value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '_' {
                character
            } else {
                '_'
            }
        })
        .collect();
    if result.starts_with(|character: char| character.is_ascii_digit()) {
        result.insert(0, '_');
    }
    result
}

pub(crate) fn milliseconds(value: &str) -> Option<u32> {
    decimal_thousandths(value).filter(|amount| *amount != 0)
}

pub(in crate::integration) fn decimal_thousandths(value: &str) -> Option<u32> {
    u32::try_from(decimal_scaled(value, 3)?).ok()
}

pub(super) fn decimal_parts(value: &str) -> Option<(u128, i32)> {
    let (mantissa, exponent) = match value.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, exponent.parse::<i32>().ok()?),
        None => (value, 0),
    };
    let mantissa = mantissa.strip_prefix('+').unwrap_or(mantissa);
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if whole.is_empty() && fraction.is_empty() {
        return None;
    }
    let digits = format!("{whole}{fraction}");
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let significant = digits.trim_end_matches('0');
    if significant.is_empty() {
        return Some((0, 0));
    }
    let power = i64::from(exponent) + i64::try_from(digits.len() - significant.len()).ok()?
        - i64::try_from(fraction.len()).ok()?;
    Some((significant.parse().ok()?, i32::try_from(power).ok()?))
}

pub(super) fn decimal_scaled(value: &str, precision: i32) -> Option<u128> {
    let (mut amount, exponent) = decimal_parts(value)?;
    let scale = exponent.checked_add(precision)?;
    if scale >= 0 {
        amount = amount.checked_mul(10u128.checked_pow(scale as u32)?)?;
    } else {
        let divisor = 10u128.checked_pow(scale.checked_neg()? as u32)?;
        if amount % divisor != 0 {
            return None;
        }
        amount /= divisor;
    }
    Some(amount)
}

pub(super) struct BehaviorIndex<'a> {
    first_set: Option<usize>,
    maps: std::collections::BTreeMap<usize, Vec<usize>>,
    pub accesses: std::collections::BTreeMap<&'a str, Vec<usize>>,
}

impl<'a> BehaviorIndex<'a> {
    pub fn new(graph: &'a Graph, behavior: usize) -> Self {
        let mut index = Self {
            first_set: None,
            maps: Default::default(),
            accesses: Default::default(),
        };
        for reference in graph.descendants(behavior, "DATA-TYPE-MAPPING-REF") {
            if let Some(&set) = graph.objects.get(&graph.elements[reference].text) {
                index.first_set.get_or_insert(set);
                for map in graph.descendants(set, "DATA-TYPE-MAP") {
                    if let Some(application) = graph.target(map, "APPLICATION-DATA-TYPE-REF") {
                        index.maps.entry(application).or_default().push(map);
                    }
                }
            }
        }
        for reference in graph.descendants(behavior, "PORT-PROTOTYPE-REF") {
            index
                .accesses
                .entry(&graph.elements[reference].text)
                .or_default()
                .push(reference);
        }
        index
    }
}

pub(super) fn implementation(
    graph: &Graph,
    context: usize,
    behavior: &BehaviorIndex,
    application: usize,
) -> Result<(usize, usize), Vec<PlanDiagnostic>> {
    let maps = behavior
        .maps
        .get(&application)
        .map_or(&[][..], Vec::as_slice);
    let [mapping] = maps else {
        let mapping_context = behavior.first_set.unwrap_or(context);
        return Err(reject(
            graph,
            maps.get(1).copied().unwrap_or(mapping_context),
            "TYPE_MAP_MISSING",
            crate::product_message!(
                "backend.integration.component.sr_unique_data_type_map_required",
                "type" => &graph.elements[application].object
            ),
        ));
    };
    let implementation = referenced(
        graph,
        *mapping,
        "IMPLEMENTATION-DATA-TYPE-REF",
        "TYPE_MAP_MISSING",
    )?;
    if !matches!(
        graph.text(implementation, "CATEGORY"),
        Some("VALUE" | "ARRAY" | "STRUCTURE")
    ) || graph
        .text(implementation, "TYPE-EMITTER")
        .is_some_and(|emitter| emitter != "RTE")
    {
        return Err(reject(
            graph,
            implementation,
            "TYPE_CONFLICT",
            crate::product_message!("backend.integration.component.sr_integer_type_required"),
        ));
    }
    let set = graph
        .ancestor(*mapping, "DATA-TYPE-MAPPING-SET")
        .ok_or_else(|| PlanDiagnostic::plan_premise(&graph.elements[*mapping].object))?;
    Ok((implementation, set))
}

/// Representations shared by the implementation and network layers.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::integration) struct SignalType<'a> {
    pub native: &'a str,
    pub bits: u16,
    pub signed: bool,
}

impl<'a> SignalType<'a> {
    pub fn from_base(graph: &'a Graph, base: usize) -> Option<Self> {
        let (native, size, _) = super::rte_types::scalar_base(graph, base)?;
        let bits = if native == "boolean" {
            1
        } else {
            size.parse().ok()?
        };
        let signed = match native {
            "uint8" | "uint16" | "uint32" | "boolean" | "float32" => false,
            "sint8" | "sint16" | "sint32" => true,
            _ => return None,
        };
        Some(Self {
            native,
            bits,
            signed,
        })
    }

    pub fn read(graph: &'a Graph, owner: usize) -> Result<Self, Vec<PlanDiagnostic>> {
        if graph.text(owner, "CATEGORY") == Some("ARRAY") {
            let element = one(
                graph,
                owner,
                graph.descendants(owner, "IMPLEMENTATION-DATA-TYPE-ELEMENT"),
                "TYPE_CONFLICT",
            )?;
            let leaf_ref = one(
                graph,
                element,
                graph.descendants(element, "IMPLEMENTATION-DATA-TYPE-REF"),
                "TYPE_CONFLICT",
            )?;
            let leaf = graph.index(&graph.elements[leaf_ref].text)?;
            let size = graph
                .text(element, "ARRAY-SIZE")
                .and_then(|size| size.parse::<u16>().ok())
                .filter(|size| (1..=64).contains(size));
            if let Some(size) = size
                && graph.text(leaf, "CATEGORY") == Some("VALUE")
                && Self::read_scalar(graph, leaf)?.native == "uint8"
            {
                return Ok(Self {
                    native: "uint8_n",
                    bits: size * 8,
                    signed: false,
                });
            }
            return Err(reject(
                graph,
                owner,
                "TYPE_CONFLICT",
                crate::product_message!("backend.integration.component.sr_integer_type_required"),
            ));
        }
        Self::read_scalar(graph, owner)
    }

    fn read_scalar(graph: &'a Graph, owner: usize) -> Result<Self, Vec<PlanDiagnostic>> {
        let reference = one(
            graph,
            owner,
            graph.descendants(owner, "BASE-TYPE-REF"),
            "TYPE_CONFLICT",
        )?;
        let base = graph.index(&graph.elements[reference].text)?;
        Self::from_base(graph, base).ok_or_else(|| {
            reject(
                graph,
                base,
                "TYPE_CONFLICT",
                crate::product_message!("backend.integration.component.sr_integer_type_required"),
            )
        })
    }

    pub fn accepts_width(self, bits: u16) -> bool {
        match self.native {
            "boolean" | "float32" | "uint8_n" => bits == self.bits,
            _ => (1..=self.bits).contains(&bits),
        }
    }

    pub fn constant(self, text: &str, bits: u16) -> Option<i64> {
        match self.native {
            "boolean" => match text {
                "true" | "1" => Some(1),
                "false" | "0" => Some(0),
                _ => None,
            },
            "float32" => {
                let value: f32 = text.parse().ok()?;
                value.is_finite().then(|| i64::from(value.to_bits()))
            }
            _ => {
                let value = i64::try_from(super::rte_types::integer_constant(text)?).ok()?;
                self.contains(value, bits).then_some(value)
            }
        }
    }

    fn contains(self, value: i64, bits: u16) -> bool {
        let upper = 1i64 << (bits - u16::from(self.signed));
        (if self.signed { -upper } else { 0 }..upper).contains(&value)
    }
}

pub(in crate::integration) fn scalar_initializer(native: &str, value: i64) -> String {
    match native {
        "boolean" => if value == 0 { "FALSE" } else { "TRUE" }.into(),
        "float32" => format!("{:e}F", f32::from_bits(value as u32)),
        _ if value == i64::from(i32::MIN) => "(-2147483647 - 1)".into(),
        _ if native.starts_with("sint") => value.to_string(),
        _ => format!("{value}u"),
    }
}

pub(in crate::integration) fn selected_channels(graph: &Graph, ecu: usize) -> Vec<usize> {
    graph
        .of_kind("CAN-PHYSICAL-CHANNEL")
        .into_iter()
        .filter(|channel| {
            graph
                .descendants(*channel, "COMMUNICATION-CONNECTOR-REF")
                .into_iter()
                .any(|reference| {
                    graph
                        .objects
                        .get(&graph.elements[reference].text)
                        .is_some_and(|connector| graph.within(*connector, ecu))
                })
        })
        .collect()
}
