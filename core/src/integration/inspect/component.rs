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
    pub handle_never_received: bool,
    pub alive_timeout_ms: Option<u32>,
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

pub(in crate::integration) fn implementation(
    graph: &Graph,
    context: usize,
    behavior: usize,
    application: usize,
) -> Result<(usize, usize), Vec<PlanDiagnostic>> {
    let sets: Vec<_> = graph
        .descendants(behavior, "DATA-TYPE-MAPPING-REF")
        .iter()
        .filter_map(|index| graph.objects.get(&graph.elements[*index].text).copied())
        .collect();
    let mapping_context = sets.first().copied().unwrap_or(context);
    let maps: Vec<_> = sets
        .into_iter()
        .flat_map(|set| graph.descendants(set, "DATA-TYPE-MAP"))
        .filter(|map| graph.target(*map, "APPLICATION-DATA-TYPE-REF") == Some(application))
        .collect();
    let [mapping] = maps.as_slice() else {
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
    if graph.text(implementation, "CATEGORY") != Some("VALUE")
        || graph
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

/// Integer representations shared by the implementation and network layers.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::integration) struct SignalInteger<'a> {
    pub native: &'a str,
    pub bits: u16,
    pub signed: bool,
}

impl<'a> SignalInteger<'a> {
    pub fn from_base(graph: &'a Graph, base: usize) -> Option<Self> {
        let (native, size, _) = super::rte_types::scalar_base(graph, base)?;
        let bits = size.parse().ok()?;
        let signed = match native {
            "uint8" | "uint16" | "uint32" => false,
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

    pub fn contains(self, value: i64, bits: u16) -> bool {
        let upper = 1i64 << (bits - u16::from(self.signed));
        (if self.signed { -upper } else { 0 }..upper).contains(&value)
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
