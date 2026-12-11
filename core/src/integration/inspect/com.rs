//! Source-backed COM group, timebase and RTE notification configuration.
use super::component::milliseconds;
use super::graph::Graph;
use super::schedule::{ScheduleContract, definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic, SignalChannel};
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComMainFunction {
    pub path: String,
    pub symbol: String,
    pub period_ms: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComRxGroup {
    pub path: String,
    pub handle: u16,
    pub members: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComReception {
    pub signal: String,
    pub user_signal: String,
    pub callback_handle: u16,
    pub first_timeout_ms: u32,
    pub timeout_ms: u32,
    pub receive_callback: String,
    pub timeout_callback: String,
    #[serde(skip)]
    pub(in crate::integration) snapshot_depth: u16,
    #[serde(skip)]
    pub(in crate::integration) group: bool,
}

impl ComReception {
    pub(in crate::integration) fn symbolic_name(&self) -> String {
        super::symbolic_names::name(
            "Rte",
            if self.group {
                "ComUserSignalGroup"
            } else {
                "ComUserSignal"
            },
            &self.user_signal,
        )
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ComRuntimeContract {
    pub callback_header: String,
    pub receive_main: ComMainFunction,
    pub transmit_main: ComMainFunction,
    pub receive_group: ComRxGroup,
    pub receptions: Vec<ComReception>,
    #[serde(skip)]
    pub(in crate::integration) deferred: std::collections::BTreeMap<String, u16>,
}

fn fail(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}
fn containers(graph: &Graph, kind: &str) -> Vec<usize> {
    graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect()
}
fn unique(
    graph: &Graph,
    context: usize,
    indices: Vec<usize>,
    code: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    if indices.len() == 1 {
        Ok(indices[0])
    } else {
        Err(fail(graph, context, code))
    }
}
fn time(value: Option<&str>) -> Option<u32> {
    value.and_then(|text| {
        if super::composition::zero_seconds(text) {
            Some(0)
        } else {
            milliseconds(text)
        }
    })
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
    signals: &[SignalChannel],
    schedule: &ScheduleContract,
) -> Result<Option<ComRuntimeContract>, Vec<PlanDiagnostic>> {
    if signals.is_empty() {
        return Ok(None);
    }
    let context = graph.index(&signals[0].com_pdu)?;
    let config = unique(
        graph,
        context,
        containers(graph, "ComConfig"),
        "COM_CONFIGURATION",
    )?;
    let general = unique(
        graph,
        context,
        containers(graph, "ComGeneral"),
        "COM_CONFIGURATION",
    )?;
    let group = unique(
        graph,
        config,
        containers(graph, "ComIPduGroup"),
        "COM_RX_GROUP",
    )?;
    let handle = value(graph, group, "ComIPduGroupHandleId", false)
        .and_then(|text| text.parse::<u16>().ok());
    if !graph.within(group, config)
        || handle != Some(0)
        || value(graph, general, "ComSupportedIPduGroups", false)
            .and_then(|text| text.parse::<u16>().ok())
            != Some(1)
        || !values(graph, group, "ComIPduGroupGroupRef", true).is_empty()
    {
        return Err(fail(graph, group, "COM_RX_GROUP"));
    }
    let main = |receive: bool| -> Result<(usize, ComMainFunction), Vec<PlanDiagnostic>> {
        let (kind, timebase, prefix) = if receive {
            (
                "ComMainFunctionRx",
                "ComMainRxTimeBase",
                "Com_MainFunctionRx",
            )
        } else {
            (
                "ComMainFunctionTx",
                "ComMainTxTimeBase",
                "Com_MainFunctionTx",
            )
        };
        let index = unique(graph, config, containers(graph, kind), "COM_TIMEBASE")?;
        let period = value(graph, index, timebase, false)
            .and_then(milliseconds)
            .ok_or_else(|| fail(graph, index, "COM_TIMEBASE"))?;
        let name = graph.text(index, "SHORT-NAME").unwrap_or("");
        let symbol = format!("{prefix}_{name}");
        if !graph.within(index, config)
            || !super::catalog::c_identifier(&symbol)
            || super::contracts::reserved_identifier(name)
            || !schedule.entities.iter().any(|entity| {
                !entity.application && entity.symbol == symbol && entity.period_ms == period
            })
        {
            return Err(fail(graph, index, "COM_TIMEBASE"));
        }
        Ok((
            index,
            ComMainFunction {
                path: graph.elements[index].object.clone(),
                symbol,
                period_ms: period,
            },
        ))
    };
    let (rx_main, receive_main) = main(true)?;
    let (tx_main, transmit_main) = main(false)?;
    // This first profile emits one PERIODIC request per configured Tx main call.
    // A different PDU period needs counters and is not silently approximated.
    for signal in signals.iter().filter(|signal| !signal.receive) {
        if signal.transmit_period_ms != Some(transmit_main.period_ms) {
            return Err(fail(graph, graph.index(&signal.com_pdu)?, "COM_TIMEBASE"));
        }
    }
    let rx_paths: BTreeSet<_> = signals
        .iter()
        .filter(|signal| signal.receive)
        .map(|signal| signal.com_pdu.as_str())
        .collect();
    if rx_paths.is_empty() {
        return Err(fail(graph, group, "COM_RX_GROUP"));
    }
    let selected_paths: BTreeSet<_> = signals
        .iter()
        .map(|signal| signal.com_pdu.as_str())
        .collect();
    let mut deferred = std::collections::BTreeMap::new();
    let selected_groups: BTreeSet<_> = signals
        .iter()
        .filter_map(|signal| signal.group_member.as_ref())
        .map(|member| member.group.as_str())
        .collect();
    for group in containers(graph, "ComSignalGroup") {
        if !graph.within(group, config)
            || !selected_groups.contains(graph.elements[group].object.as_str())
        {
            return Err(fail(graph, group, "COM_GROUP_MAPPING"));
        }
    }
    for pdu in containers(graph, "ComIPdu") {
        let path = graph.elements[pdu].object.as_str();
        let receive = rx_paths.contains(path);
        let groups = values(graph, pdu, "ComIPduGroupRef", true);
        let required = if receive {
            vec![graph.elements[group].object.as_str()]
        } else {
            Vec::new()
        };
        match value(graph, pdu, "ComIPduSignalProcessing", false) {
            Some("IMMEDIATE") => {}
            Some("DEFERRED") if receive => {
                let depth = signals
                    .iter()
                    .filter(|signal| signal.com_pdu == path)
                    .filter_map(|signal| signal.queue_length)
                    .max()
                    .unwrap_or(1);
                deferred.insert(path.to_owned(), depth);
            }
            _ => return Err(fail(graph, pdu, "COM_FEATURE_UNSUPPORTED")),
        }
        if value(graph, pdu, "ComIPduCallout", false).is_some() {
            return Err(fail(graph, pdu, "COM_FEATURE_UNSUPPORTED"));
        }
        for tx in graph
            .descendants(pdu, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|index| definition_is(graph, *index, "ComTxIPdu"))
        {
            if value(graph, tx, "ComMinimumDelayTime", false)
                .is_some_and(|text| text.parse::<f64>().ok() != Some(0.0))
            {
                return Err(fail(graph, tx, "COM_FEATURE_UNSUPPORTED"));
            }
        }
        let expected_main = if receive { rx_main } else { tx_main };
        if !selected_paths.contains(path)
            || groups != required
            || value(graph, pdu, "ComIPduMainFunctionRef", true)
                != Some(graph.elements[expected_main].object.as_str())
        {
            return Err(fail(graph, pdu, "COM_RX_GROUP"));
        }
    }
    let user = unique(
        graph,
        config,
        containers(graph, "ComUserModuleCnf"),
        "COM_CALLBACK",
    )?;
    if graph.text(user, "DEFINITION-REF")
        != Some("/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf")
        || value(graph, user, "ComUserHeaderInclude", false) != Some("Rte_Com.h")
    {
        return Err(fail(graph, user, "COM_CALLBACK"));
    }
    let callbacks = containers(graph, "ComUserCallback");
    if callbacks.len() != 2 || callbacks.iter().any(|index| !graph.within(*index, user)) {
        return Err(fail(graph, user, "COM_CALLBACK"));
    }
    let callback = |kind: &str, symbol: &str| -> Result<usize, Vec<PlanDiagnostic>> {
        let index = unique(
            graph,
            user,
            callbacks
                .iter()
                .copied()
                .filter(|index| value(graph, *index, "ComUserCallbackType", false) == Some(kind))
                .collect(),
            "COM_CALLBACK",
        )?;
        if value(graph, index, "ComUserCallbackName", false) != Some(symbol) {
            return Err(fail(graph, index, "COM_CALLBACK"));
        }
        Ok(index)
    };
    let ack = callback("COM_RX_ACK", "Rte_COMCbk")?;
    let timeout = callback("COM_RX_TOUT", "Rte_COMCbkRxTOut")?;
    let mut seen = BTreeSet::new();
    let mut receptions = Vec::new();
    let mut accepted = BTreeSet::new();
    let mut seen_signals = BTreeSet::new();
    let target = |signal: &SignalChannel| {
        signal
            .group_member
            .as_ref()
            .map_or(signal.com_signal.clone(), |group| group.group.clone())
    };
    for signal in signals.iter().filter(|signal| signal.receive) {
        let selected = target(signal);
        if !seen_signals.insert(selected.clone()) {
            continue;
        }
        let index = graph.index(&selected)?;
        let (kind, reference, mapping) = match &signal.group_member {
            Some(group) => (
                "ComUserSignalGroup",
                "ComUserSystemTemplateSignalGroupRef",
                group.mapping.as_str(),
            ),
            None => (
                "ComUserSignal",
                "ComUserSystemTemplateSystemSignalRef",
                signal.signal_mapping.as_str(),
            ),
        };
        let user_signal = unique(
            graph,
            index,
            containers(graph, kind)
                .into_iter()
                .filter(|user_signal| value(graph, *user_signal, reference, true) == Some(mapping))
                .collect(),
            "COM_CALLBACK",
        )?;
        let handle = value(graph, user_signal, "ComUserCbkHandleId", false)
            .and_then(|text| text.parse::<u16>().ok())
            .ok_or_else(|| fail(graph, user_signal, "COM_CALLBACK"))?;
        let refs = values(graph, user_signal, "ComUserCallbackRef", true);
        let required = BTreeSet::from([
            graph.elements[ack].object.as_str(),
            graph.elements[timeout].object.as_str(),
        ]);
        if !graph.within(user_signal, user)
            || !seen.insert(handle)
            || refs.len() != 2
            || refs.into_iter().collect::<BTreeSet<_>>() != required
        {
            return Err(fail(graph, user_signal, "COM_CALLBACK"));
        }
        accepted.insert(user_signal);
        let first = time(value(graph, index, "ComFirstTimeout", false))
            .ok_or_else(|| fail(graph, index, "COM_TIMEOUT"))?;
        let regular = time(value(graph, index, "ComTimeout", false))
            .ok_or_else(|| fail(graph, index, "COM_TIMEOUT"))?;
        if first != 0
            || regular != signal.deadline_ms.unwrap_or(0)
            || regular % receive_main.period_ms != 0
        {
            return Err(fail(graph, index, "COM_TIMEOUT"));
        }
        receptions.push(ComReception {
            signal: selected.clone(),
            user_signal: graph.elements[user_signal].object.clone(),
            callback_handle: handle,
            first_timeout_ms: first,
            timeout_ms: regular,
            receive_callback: "Rte_COMCbk".into(),
            timeout_callback: "Rte_COMCbkRxTOut".into(),
            snapshot_depth: signals
                .iter()
                .filter(|channel| target(channel) == selected)
                .filter_map(|channel| channel.queue_length)
                .max()
                .unwrap_or(0),
            group: signal.group_member.is_some(),
        });
    }
    if let Some(unbound) = containers(graph, "ComUserSignal")
        .into_iter()
        .chain(containers(graph, "ComUserSignalGroup"))
        .find(|index| !accepted.contains(index))
    {
        return Err(fail(graph, unbound, "COM_CALLBACK"));
    }
    receptions.sort_by(|left, right| left.signal.cmp(&right.signal));
    Ok(Some(ComRuntimeContract {
        callback_header: value(graph, user, "ComUserHeaderInclude", false)
            .ok_or_else(|| fail(graph, user, "COM_CALLBACK"))?
            .into(),
        receive_main,
        transmit_main,
        receive_group: ComRxGroup {
            path: graph.elements[group].object.clone(),
            handle: 0,
            members: rx_paths.into_iter().map(str::to_owned).collect(),
        },
        receptions,
        deferred,
    }))
}

pub(in crate::integration) fn snapshot_capacity(signals: &[SignalChannel]) -> (u64, u16) {
    let mut depths =
        std::collections::BTreeMap::<&str, (u16, std::collections::BTreeMap<&str, u16>)>::new();
    for signal in signals
        .iter()
        .filter(|signal| signal.queue_length.is_some())
    {
        let depth = signal.queue_length.unwrap_or(0);
        let width = if signal.array_initial.is_empty() {
            4
        } else {
            signal.bit_length / 8
        };
        let key = signal
            .group_member
            .as_ref()
            .map_or(signal.com_signal.as_str(), |group| group.group.as_str());
        let entry = depths.entry(key).or_default();
        entry.0 = entry.0.max(depth);
        entry.1.insert(&signal.com_signal, width);
    }
    let mut total = 0u64;
    let mut max_width = 0u16;
    for (depth, members) in depths.values() {
        let width: u16 = members.values().copied().sum();
        total += u64::from(*depth) * u64::from(width);
        max_width = max_width.max(width);
    }
    (total, max_width)
}

/// ECUC symbolic name of the selected ComSignal (TPS_ECUC_02108).
pub(in crate::integration) fn symbolic_name(path: &str) -> String {
    super::symbolic_names::name("Com", "ComSignal", path)
}
