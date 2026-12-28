//! Source-backed COM group, timebase and RTE notification configuration.
use super::component::milliseconds;
use super::graph::Graph;
use super::schedule::{ScheduleContract, definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic, SignalChannel};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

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
    pub(in crate::integration) timeout_event: Option<u16>,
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
    #[serde(skip)]
    pub(in crate::integration) retry_failed: bool,
    #[serde(skip)]
    pub(in crate::integration) policies: BTreeMap<String, Policy>,
    #[serde(skip)]
    pub(in crate::integration) triggers: BTreeSet<String>,
    #[serde(skip)]
    pub(in crate::integration) acknowledgements: BTreeMap<String, String>,
    pub callback_header: String,
    pub receive_main: ComMainFunction,
    pub transmit_main: ComMainFunction,
    pub receive_group: ComRxGroup,
    pub receptions: Vec<ComReception>,
    #[serde(skip)]
    pub(in crate::integration) first_ticks: BTreeMap<String, u32>,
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
fn callback_target(signal: &SignalChannel) -> &str {
    signal
        .group_member
        .as_ref()
        .map_or(&signal.com_signal, |group| &group.group)
}

fn containers(graph: &Graph, kind: &str) -> Vec<usize> {
    graph.containers(kind).to_vec()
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
#[derive(Clone, Debug, Default)]
pub(in crate::integration) struct Policy {
    pub period: u32,
    pub delay: u32,
    pub repetition: u32,
    pub direct: bool,
    pub count: u8,
    pub hook: Option<String>,
    pub protection: Option<Protection>,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct Protection {
    pub profile: &'static str,
    pub crc: u8,
    pub bit: u16,
    pub delta: u8,
    pub id: u16,
    pub list: Option<[u8; 16]>,
}

// Exact decimal conversion avoids a spurious extra tick at a binary float boundary.
fn ticks(seconds: &str, base: u32) -> Option<u32> {
    let (amount, power) = super::component::decimal_parts(seconds)?;
    let scale = power.checked_add(3)?;
    let ms = if scale >= 0 {
        amount.checked_mul(10u128.checked_pow(scale as u32)?)?
    } else {
        amount.div_ceil(10u128.checked_pow(scale.unsigned_abs())?)
    };
    (ms <= 3_600_000 && base != 0).then(|| (ms as u32).div_ceil(base))
}

// Generated COM callout names carry the wire layout. No additional ECUC parameter.
fn protection(name: &str, members: &[&SignalChannel]) -> Option<Protection> {
    let mut parts = name.strip_prefix("E2E_")?.split('_');
    let profile = parts.next()?;
    let data = parts.next()?;
    let crc: u8 = parts.next()?.parse().ok()?;
    let bit: u16 = parts.next()?.parse().ok()?;
    let delta: u8 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || delta == 0 || !data.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let length = u32::from(members.first()?.pdu_length);
    let start = u32::from(crc) * 8;
    let counter = u32::from(bit);
    let mut id = 0;
    let mut list = None;
    let (profile, width) = match profile {
        "P01" if length <= 32 && bit.is_multiple_of(4) && delta < 15 && data.len() == 4 => {
            id = u16::from_str_radix(data, 16).ok()?;
            ("COM_P01", 4)
        }
        "P02" if crc == 0 && bit == 8 && delta < 16 && data.len() == 32 => {
            let mut ids = [0; 16];
            for (i, item) in ids.iter_mut().enumerate() {
                *item = u8::from_str_radix(&data[i * 2..i * 2 + 2], 16).ok()?;
            }
            list = Some(ids);
            ("COM_P02", 4)
        }
        "P05" if counter == start + 16 && data.len() == 4 => {
            id = u16::from_str_radix(data, 16).ok()?;
            ("COM_P05", 8)
        }
        _ => return None,
    };
    let checksum = start..start + width * 2;
    let sequence = counter..counter + width;
    if checksum.end > length * 8
        || sequence.end > length * 8
        || sequence.clone().any(|b| checksum.contains(&b))
        || members.iter().any(|s| {
            super::signals::occupied_bits(s.start_bit, s.bit_length, s.big_endian)
                .any(|b| checksum.contains(&b) || sequence.contains(&b))
        })
    {
        return None;
    }
    Some(Protection {
        profile,
        crc,
        bit,
        delta,
        id,
        list,
    })
}

pub(super) fn time(value: Option<&str>) -> Option<u32> {
    value.map_or(Some(0), |text| {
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
    dem: Option<&super::dem::DemContract>,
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
    let mut groups = containers(graph, "ComIPduGroup");
    let control = !containers(graph, "DcmDspComControl").is_empty();
    groups.sort_by_key(|g| value(graph, *g, "ComIPduGroupHandleId", false));
    if groups.len() != if control { 2 } else { 1 }
        || (control
            && (value(graph, groups[1], "ComIPduGroupHandleId", false) != Some("1")
                || !graph.within(groups[1], config)
                || !values(graph, groups[1], "ComIPduGroupGroupRef", true).is_empty()))
    {
        return Err(fail(graph, config, "COM_RX_GROUP"));
    }
    let group = groups[0];
    let tx_group = groups.get(1).map(|g| graph.elements[*g].object.as_str());
    let handle = value(graph, group, "ComIPduGroupHandleId", false)
        .and_then(|text| text.parse::<u16>().ok());
    if !graph.within(group, config)
        || handle != Some(0)
        || value(graph, general, "ComSupportedIPduGroups", false)
            .and_then(|text| text.parse::<u16>().ok())
            != Some(groups.len() as u16)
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
    let mut policies = BTreeMap::new();
    let mut triggers = BTreeSet::new();
    let mut acknowledgements = BTreeMap::new();
    let mut hooks = BTreeMap::new();
    let rx_paths: BTreeSet<_> = signals
        .iter()
        .filter(|signal| signal.receive)
        .map(|signal| signal.com_pdu.as_str())
        .collect();
    // A genuine Tx-only ECU has no receive PDUs. Keep rejecting dangling
    // receive configuration when its application mapping has been removed.
    if rx_paths.is_empty()
        && containers(graph, "ComIPdu")
            .iter()
            .any(|pdu| value(graph, *pdu, "ComIPduDirection", false) == Some("RECEIVE"))
    {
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
    if let Some(gw) = containers(graph, "ComGwMapping").first().copied() {
        return Err(fail(graph, gw, "COM_GW_UNSUPPORTED"));
    }
    for group in containers(graph, "ComSignalGroup") {
        if !graph.within(group, config)
            || !selected_groups.contains(graph.elements[group].object.as_str())
        {
            return Err(fail(graph, group, "COM_GROUP_MAPPING"));
        }
    }
    let mut by_pdu = BTreeMap::new();
    for signal in signals {
        by_pdu
            .entry(signal.com_pdu.as_str())
            .or_insert_with(Vec::new)
            .push(signal);
    }
    for pdu in containers(graph, "ComIPdu") {
        let path = graph.elements[pdu].object.as_str();
        let receive = rx_paths.contains(path);
        let members = by_pdu.remove(path).unwrap_or_default();
        let groups = values(graph, pdu, "ComIPduGroupRef", true);
        let required = if receive {
            vec![graph.elements[group].object.as_str()]
        } else {
            tx_group.into_iter().collect()
        };
        match value(graph, pdu, "ComIPduSignalProcessing", false) {
            Some("IMMEDIATE") => {}
            Some("DEFERRED") if receive => {
                let depth = members
                    .iter()
                    .filter_map(|signal| signal.queue_length)
                    .max()
                    .unwrap_or(1);
                deferred.insert(path.to_owned(), depth);
            }
            _ => return Err(fail(graph, pdu, "COM_FEATURE_UNSUPPORTED")),
        }
        let mut policy = Policy::default();
        let invalid = || fail(graph, pdu, "COM_FEATURE_UNSUPPORTED");
        if let Some(hook) = value(graph, pdu, "ComIPduCallout", false) {
            if hook.starts_with("E2E_") {
                policy.protection = Some(protection(hook, &members).ok_or_else(invalid)?);
            } else if super::catalog::c_identifier(hook)
                && !super::contracts::reserved_identifier(hook)
                && !super::composition::runtime_namespace(hook)
                && !hook.starts_with("Com_")
                && !hook.starts_with("Rte_")
                && hooks
                    .insert(hook, receive)
                    .is_none_or(|previous| previous == receive)
            {
                policy.hook = Some(hook.to_string());
            } else {
                return Err(invalid());
            }
        }
        let children = graph.descendants(pdu, "ECUC-CONTAINER-VALUE");
        if children
            .iter()
            .any(|i| definition_is(graph, *i, "ComTxModeFalse"))
        {
            return Err(invalid());
        }
        for tx in children
            .iter()
            .copied()
            .filter(|i| definition_is(graph, *i, "ComTxIPdu"))
        {
            if receive {
                return Err(invalid());
            }
            let mode = children
                .iter()
                .copied()
                .find(|i| definition_is(graph, *i, "ComTxMode"))
                .ok_or_else(invalid)?;
            let event = matches!(
                value(graph, mode, "ComTxModeMode", false),
                Some("DIRECT" | "MIXED")
            );
            policy.direct = event;
            let count = value(graph, mode, "ComTxModeNumberOfRepetitions", false);
            let repeat = value(graph, mode, "ComTxModeRepetitionPeriod", false);
            policy.count = count.unwrap_or("0").parse().map_err(|_| invalid())?;
            if (!event && count.is_some()) || (repeat.is_some() != (policy.count > 0)) {
                return Err(fail(graph, mode, "COM_FEATURE_UNSUPPORTED"));
            }
            let base = transmit_main.period_ms;
            policy.repetition = ticks(repeat.unwrap_or("0"), base)
                .ok_or_else(invalid)?
                .max(1);
            policy.delay = ticks(
                value(graph, tx, "ComMinimumDelayTime", false).unwrap_or("0"),
                base,
            )
            .ok_or_else(invalid)?;
            if let Some(period) = members.first().and_then(|s| s.transmit_period_ms) {
                if !period.is_multiple_of(base) || (!event && period != base) {
                    return Err(fail(graph, pdu, "COM_TIMEBASE"));
                }
                policy.period = period / base;
            }
            for signal in &members {
                let name = signal
                    .group_member
                    .as_ref()
                    .map_or(&signal.com_signal, |g| &g.group);
                if value(graph, graph.index(name)?, "ComTransferProperty", false)
                    == Some("TRIGGERED")
                {
                    triggers.insert(name.clone());
                }
            }
        }
        policies.insert(path.to_owned(), policy);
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
    if !(2..=3).contains(&callbacks.len())
        || callbacks.iter().any(|index| !graph.within(*index, user))
    {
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
    let tx_ack = (callbacks.len() == 3)
        .then(|| callback("COM_TX_ACK", "Rte_COMCbkTAck"))
        .transpose()?;
    let mut seen = BTreeSet::new();
    let mut receptions = Vec::new();
    let mut first_ticks = BTreeMap::new();
    let mut events = BTreeSet::new();
    let mut accepted = BTreeSet::new();
    let mut seen_signals = BTreeSet::new();
    let users = super::schedule::referencing(
        graph,
        "ComUserSignal",
        "ComUserSystemTemplateSystemSignalRef",
        false,
    );
    let group_users = super::schedule::referencing(
        graph,
        "ComUserSignalGroup",
        "ComUserSystemTemplateSignalGroupRef",
        false,
    );
    let mut depths = BTreeMap::new();
    for signal in signals {
        if let Some(depth) = signal.queue_length {
            let entry = depths.entry(callback_target(signal)).or_insert(0);
            *entry = depth.max(*entry);
        }
    }
    for signal in signals {
        let selected = callback_target(signal).to_owned();
        if !seen_signals.insert(selected.clone()) {
            continue;
        }
        let index = graph.index(&selected)?;
        let bindings = match &signal.group_member {
            Some(group) => group_users.get(group.mapping.as_str()),
            None => users.get(signal.signal_mapping.as_str()),
        }
        .cloned()
        .unwrap_or_default();
        if !signal.receive && bindings.is_empty() {
            continue;
        }
        let user_signal = unique(graph, index, bindings, "COM_CALLBACK")?;
        let handle = value(graph, user_signal, "ComUserCbkHandleId", false)
            .and_then(|text| text.parse::<u16>().ok())
            .ok_or_else(|| fail(graph, user_signal, "COM_CALLBACK"))?;
        let refs = values(graph, user_signal, "ComUserCallbackRef", true);
        if !signal.receive {
            let tx = tx_ack.ok_or_else(|| fail(graph, user_signal, "COM_CALLBACK"))?;
            if !graph.within(user_signal, user)
                || !seen.insert(handle)
                || refs != [graph.elements[tx].object.as_str()]
            {
                return Err(fail(graph, user_signal, "COM_CALLBACK"));
            }
            accepted.insert(user_signal);
            acknowledgements.insert(selected, graph.elements[user_signal].object.clone());
            continue;
        }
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
        let regular = signal.deadline_ms.unwrap_or(0);
        // SWS_Com_00333: a disabled periodic deadline also disables the first timer.
        let first = if regular == 0 {
            0
        } else {
            let first = time(value(graph, index, "ComFirstTimeout", false))
                .ok_or_else(|| fail(graph, index, "COM_TIMEOUT"))?;
            if !first.is_multiple_of(receive_main.period_ms)
                || !regular.is_multiple_of(receive_main.period_ms)
            {
                return Err(fail(graph, index, "COM_TIMEOUT"));
            }
            // No update bits. Never arm a zero-first receiver on behalf of another.
            let ticks = first / receive_main.period_ms;
            let minimum = first_ticks.entry(signal.com_pdu.clone()).or_insert(ticks);
            if (*minimum == 0) != (ticks == 0) {
                return Err(fail(graph, index, "COM_SHARED_DEADLINE"));
            }
            *minimum = (*minimum).min(ticks);
            first
        };
        let timeout_event = value(graph, index, "AutraComTimeoutEventRef", true)
            .map(|path| {
                let event = graph.index(path)?;
                let id =
                    value(graph, event, "DemEventId", false).and_then(|id| id.parse::<u16>().ok());
                id.filter(|id| {
                    regular != 0
                        && definition_is(graph, event, "DemEventParameter")
                        && dem.is_some_and(|config| {
                            config
                                .events
                                .iter()
                                .any(|item| item.id == *id && item.dtc != 0)
                        })
                        && events.insert(*id)
                })
                .ok_or_else(|| fail(graph, index, "COM_TIMEOUT_EVENT"))
            })
            .transpose()?;
        receptions.push(ComReception {
            signal: selected.clone(),
            user_signal: graph.elements[user_signal].object.clone(),
            callback_handle: handle,
            first_timeout_ms: first,
            timeout_event,
            timeout_ms: regular,
            receive_callback: "Rte_COMCbk".into(),
            timeout_callback: "Rte_COMCbkRxTOut".into(),
            snapshot_depth: depths.get(selected.as_str()).copied().unwrap_or(0),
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
    if tx_ack.is_some() && acknowledgements.is_empty() {
        return Err(fail(graph, user, "COM_CALLBACK"));
    }
    let retry_failed = matches!(
        value(graph, general, "ComRetryFailedTransmitRequests", false),
        Some("true" | "1")
    );
    if !retry_failed
        && triggers.is_empty()
        && acknowledgements.is_empty()
        && policies
            .values()
            .all(|p| p.hook.is_none() && p.protection.is_none() && p.delay == 0 && p.period <= 1)
        && signals
            .iter()
            .all(|s| s.receive || s.transmit_period_ms.is_some())
    {
        policies.clear();
    }
    receptions.sort_by(|left, right| left.signal.cmp(&right.signal));
    first_ticks.retain(|_, ticks| *ticks != 0);
    Ok(Some(ComRuntimeContract {
        retry_failed,
        first_ticks,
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
        policies,
        triggers,
        acknowledgements,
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
