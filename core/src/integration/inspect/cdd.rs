//! CAN interface routes to the configured upper communication-interface CDD.
use super::can_id::{self, EXTENDED, EXTENDED_MAX, FD};
use super::graph::Graph;
use super::schedule::{definition_is, value};
use super::{DiagnosticCategory, PlanDiagnostic};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(in crate::integration) enum Filter {
    Exact,
    Range(u32),
    Mask(u32),
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct CddRoute {
    pub prefix: String,
    pub can_if_pdu: String,
    pub can_id: u32,
    pub handle: u16,
    pub accepts_fd: bool,
    pub length: u8,
    pub filter: Filter,
}

fn fail(graph: &Graph, object: usize, code: &str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        object,
        DiagnosticCategory::Input,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}

fn enabled(graph: &Graph, object: usize, parameter: &str) -> bool {
    matches!(value(graph, object, parameter, false), Some("true" | "1"))
}

fn integer(graph: &Graph, object: usize, parameter: &str) -> Option<u32> {
    value(graph, object, parameter, false).and_then(crate::definitions::unsigned_integer)
}

fn reference(graph: &Graph, object: usize, parameter: &str) -> Option<usize> {
    value(graph, object, parameter, true).and_then(|path| graph.objects.get(path).copied())
}

fn containers<'a>(graph: &'a Graph, kind: &'a str) -> impl Iterator<Item = usize> + 'a {
    graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(move |index| definition_is(graph, *index, kind))
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct TpClient {
    pub prefix: String,
    pub cancel_tx: bool,
    pub cancel_rx: bool,
}

pub(super) struct Cdd {
    pub client: Option<TpClient>,
    prefix: String,
    module: usize,
    pub pdus: BTreeSet<String>,
}

impl Cdd {
    pub(super) fn inspect(
        graph: &Graph,
        catalog: &crate::definitions::DefinitionCatalog,
    ) -> Result<Option<Self>, Vec<PlanDiagnostic>> {
        let mut modules = containers(graph, "PduRBswModules");
        let Some(module) = modules.next() else {
            return Ok(None);
        };
        if let Some(duplicate) = modules.next() {
            return Err(fail(graph, duplicate, "CDD_MODULE"));
        }
        let target = reference(graph, module, "PduRBswModuleRef")
            .ok_or_else(|| fail(graph, module, "CDD_MODULE"))?;
        let definition = graph
            .text(target, "DEFINITION-REF")
            .ok_or_else(|| fail(graph, target, "CDD_MODULE"))?;
        let prefix = catalog
            .api_service_prefix(definition)
            .filter(|prefix| !prefix.is_empty() && super::component::c_name(prefix) == *prefix)
            .filter(|prefix| {
                !matches!(
                    *prefix,
                    "Com" | "Dcm" | "CanIf" | "CanTp" | "PduR" | "LSduR" | "CanNm"
                )
            })
            .ok_or_else(|| fail(graph, target, "CDD_PREFIX"))?;
        let has = |name| enabled(graph, module, name);
        let tp = has("PduRTransportProtocol");
        if !has("PduRUpperModule")
            || has("PduRCommunicationInterface") == tp
            || [
                "PduRLowerModule",
                "PduRTriggertransmit",
                "PduRReleaseRxBuffer",
                "PduRRetransmission",
            ]
            .into_iter()
            .any(has)
            || [
                "PduRCopyRxData",
                "PduRCopyTxData",
                "PduRStartOfReception",
                "PduRTpRxIndication",
                "PduRTpTransmit",
                "PduRTpTxConfirmation",
            ]
            .into_iter()
            .any(|name| has(name) != tp)
            || (!tp && (has("PduRCancelReceive") || has("PduRCancelTransmit")))
            || (tp && (has("PduRRxIndication") || has("PduRTxConfirmation") || has("PduRTransmit")))
        {
            return Err(fail(graph, module, "CDD_MODULE"));
        }
        let client = tp.then(|| TpClient {
            prefix: prefix.into(),
            cancel_tx: has("PduRCancelTransmit"),
            cancel_rx: has("PduRCancelReceive"),
        });
        let pdus = graph
            .descendants(target, "VALUE-REF")
            .into_iter()
            .map(|reference| &graph.elements[reference].text)
            .filter(|pdu| {
                graph
                    .objects
                    .get(*pdu)
                    .is_some_and(|index| definition_is(graph, *index, "Pdu"))
            })
            .cloned()
            .collect();
        Ok(Some(Self {
            prefix: prefix.into(),
            module,
            client,
            pdus,
        }))
    }

    pub(super) fn endpoint(
        &self,
        graph: &Graph,
        pdu: usize,
    ) -> Result<Option<(bool, CddRoute)>, Vec<PlanDiagnostic>> {
        if !self.pdus.contains(&graph.elements[pdu].object) {
            return Ok(None);
        }
        let configured: Vec<_> = [
            (true, "CanIfRxPduCfg", "CanIfRxPduRef"),
            (false, "CanIfTxPduCfg", "CanIfTxPduRef"),
        ]
        .into_iter()
        .flat_map(|(receive, kind, param)| {
            containers(graph, kind)
                .filter(move |index| reference(graph, *index, param) == Some(pdu))
                .map(move |index| (receive, index))
        })
        .collect();
        let [(receive, index)] = configured.as_slice() else {
            return Err(fail(graph, pdu, "CDD_CANIF_ROUTE"));
        };
        let (receive, index) = (*receive, *index);
        let (can_id, accepts_fd) = can_id::pdu_id(graph, index, receive)
            .ok_or_else(|| fail(graph, index, "CAN_ID_CONFLICT"))?;
        let handle = integer(
            graph,
            index,
            if receive {
                "CanIfRxPduId"
            } else {
                "CanIfTxPduId"
            },
        )
        .and_then(|id| u16::try_from(id).ok())
        .ok_or_else(|| fail(graph, index, "CDD_CANIF_ROUTE"))?;
        let max = if (can_id & FD != 0) || (receive && accepts_fd) {
            64
        } else {
            8
        };
        let capacity = integer(graph, pdu, "PduLength")
            .filter(|len| (1..=max).contains(len))
            .ok_or_else(|| fail(graph, pdu, "CDD_LENGTH"))?;
        let (length, filter) = if receive {
            if !enabled(graph, self.module, "PduRRxIndication") {
                return Err(fail(graph, self.module, "CDD_MODULE"));
            }
            check_metadata(graph, pdu)?;
            let length = if enabled(graph, index, "CanIfRxPduDataLengthCheck") {
                integer(graph, index, "CanIfRxPduDataLength")
                    .filter(|len| *len <= capacity)
                    .ok_or_else(|| fail(graph, index, "CDD_LENGTH"))?
            } else {
                0
            };
            (length, inspect_filter(graph, index, can_id)?)
        } else {
            if !enabled(graph, self.module, "PduRTransmit")
                || !enabled(graph, self.module, "PduRTxConfirmation")
                || reference(graph, pdu, "MetaDataTypeRef").is_some()
            {
                return Err(fail(graph, pdu, "CDD_CANIF_ROUTE"));
            }
            (capacity, Filter::Exact)
        };
        Ok(Some((
            receive,
            CddRoute {
                prefix: self.prefix.clone(),
                can_if_pdu: graph.elements[index].object.clone(),
                can_id,
                accepts_fd,
                handle,
                length: length as u8,
                filter,
            },
        )))
    }
}

pub(super) fn check_can_id_32_metadata(
    graph: &Graph,
    pdu: usize,
    require_can_if_explicit: bool,
) -> Result<(), Vec<PlanDiagnostic>> {
    let metadata =
        reference(graph, pdu, "MetaDataTypeRef").ok_or_else(|| fail(graph, pdu, "CDD_METADATA"))?;
    let items: Vec<_> = containers(graph, "MetaDataItem")
        .filter(|item| graph.within(*item, metadata))
        .collect();
    let can_if_ok = if require_can_if_explicit {
        containers(graph, "CanIfPublicCfg")
            .any(|index| enabled(graph, index, "CanIfMetaDataSupport"))
    } else {
        !containers(graph, "CanIfPublicCfg").any(|index| {
            matches!(
                value(graph, index, "CanIfMetaDataSupport", false),
                Some("false" | "0")
            )
        })
    };
    if !matches!(items.as_slice(), [item]
        if value(graph, *item, "MetaDataItemType", false) == Some("CAN_ID_32") &&
            integer(graph, *item, "MetaDataItemLength") == Some(4))
        || !can_if_ok
    {
        return Err(fail(graph, metadata, "CDD_METADATA"));
    }
    Ok(())
}

fn check_metadata(graph: &Graph, pdu: usize) -> Result<(), Vec<PlanDiagnostic>> {
    check_can_id_32_metadata(graph, pdu, false)?;
    let metadata =
        reference(graph, pdu, "MetaDataTypeRef").ok_or_else(|| fail(graph, pdu, "CDD_METADATA"))?;
    if !containers(graph, "PduRGeneral").any(|index| enabled(graph, index, "PduRMetaDataSupport")) {
        return Err(fail(graph, metadata, "CDD_METADATA"));
    }
    Ok(())
}

pub(super) fn inspect_filter(
    graph: &Graph,
    rx: usize,
    id: u32,
) -> Result<Filter, Vec<PlanDiagnostic>> {
    let range = containers(graph, "CanIfRxPduCanIdRange").find(|range| graph.within(*range, rx));
    let mask = integer(graph, rx, "CanIfRxPduCanIdMask");
    let max = if id & EXTENDED != 0 {
        EXTENDED_MAX
    } else {
        0x7ff
    };
    let base = id & EXTENDED_MAX;
    let filter = match (range, mask) {
        (None, None) => return Ok(Filter::Exact),
        (Some(range), None) if value(graph, rx, "CanIfRxPduCanId", false).is_none() => {
            let upper = integer(graph, range, "CanIfRxPduCanIdRangeUpperCanId")
                .filter(|upper| (base..=max).contains(upper))
                .ok_or_else(|| fail(graph, range, "CANIF_RX_FILTER"))?;
            Filter::Range(upper)
        }
        (None, Some(mask)) if mask <= max => Filter::Mask(mask),
        _ => return Err(fail(graph, rx, "CANIF_RX_FILTER")),
    };
    let hrh = reference(graph, rx, "CanIfRxPduHrhIdRef")
        .ok_or_else(|| fail(graph, rx, "CANIF_RX_FILTER"))?;
    let format = if id & EXTENDED != 0 {
        "EXTENDED"
    } else {
        "STANDARD"
    };
    let mut contained = false;
    for entry in containers(graph, "CanIfHrhRangeCfg").filter(|entry| graph.within(*entry, hrh)) {
        let (filter_base, hrh_filter) = hrh_range(graph, entry)?;
        if value(graph, entry, "CanIfHrhRangeRxPduRangeCanIdType", false) == Some(format) {
            contained |= match (hrh_filter, filter) {
                (Filter::Range(end), Filter::Range(upper)) => {
                    (filter_base <= base) && (upper <= end)
                }
                (Filter::Range(end), Filter::Mask(mask)) => {
                    filter_base <= (base & mask) && ((base & mask) | (max & !mask)) <= end
                }
                (Filter::Mask(mask), Filter::Mask(bits)) => {
                    (mask & bits == mask) && (base & mask == filter_base & mask)
                }
                (Filter::Mask(mask), Filter::Range(upper)) => {
                    let varying = 32 - (base ^ upper).leading_zeros();
                    (mask >> varying << varying == mask) && (base & mask == filter_base & mask)
                }
                _ => false,
            };
        }
    }
    if !contained {
        return Err(fail(graph, rx, "CANIF_RX_FILTER"));
    }
    Ok(filter)
}

fn hrh_range(graph: &Graph, entry: usize) -> Result<(u32, Filter), Vec<PlanDiagnostic>> {
    let max = match value(graph, entry, "CanIfHrhRangeRxPduRangeCanIdType", false) {
        Some("STANDARD") => 0x7ff,
        Some("EXTENDED") => EXTENDED_MAX,
        _ => return Err(fail(graph, entry, "CANIF_RX_FILTER")),
    };
    match [
        "CanIfHrhRangeRxPduLowerCanId",
        "CanIfHrhRangeRxPduUpperCanId",
        "CanIfHrhRangeBaseId",
        "CanIfHrhRangeMask",
    ]
    .map(|parameter| integer(graph, entry, parameter))
    {
        [Some(lower), Some(upper), None, None] if lower <= upper && upper <= max => {
            Ok((lower, Filter::Range(upper)))
        }
        [None, None, Some(base), Some(mask)] if base <= max && mask <= max => {
            Ok((base, Filter::Mask(mask)))
        }
        _ => Err(fail(graph, entry, "CANIF_RX_FILTER")),
    }
}

fn intersects_mask(lower: u32, upper: u32, base: u32, mask: u32) -> bool {
    if lower & mask == base & mask {
        return true;
    }
    // The smallest matching ID above lower shares its prefix, has one higher
    // bit, then fills the suffix with only those ones required by the mask.
    (0..29).any(|bit| {
        let pivot = 1u32 << bit;
        let suffix = pivot - 1;
        let candidate = (lower & !suffix) | pivot | (base & mask & suffix);
        lower & pivot == 0 && candidate <= upper && candidate & mask == base & mask
    })
}

pub(super) struct RxRouteCheck<'a> {
    pub can_if_pdu: &'a str,
    pub channel: &'a str,
    pub can_id: u32,
    pub accepts_fd: bool,
    pub filter: Filter,
    pub strict_against_exact: bool,
}

fn filter_matches_exact(base: u32, filter: Filter, exact: u32) -> bool {
    match filter {
        Filter::Exact => base == exact,
        Filter::Range(end) => base <= exact && exact <= end,
        Filter::Mask(mask) => (exact & mask) == (base & mask),
    }
}

fn routes_conflict(a: &RxRouteCheck<'_>, a_hrh: usize, b: &RxRouteCheck<'_>, b_hrh: usize) -> bool {
    if a.channel != b.channel
        || (a.can_id & EXTENDED) != (b.can_id & EXTENDED)
        || ((a.can_id & FD != b.can_id & FD) && !a.accepts_fd && !b.accepts_fd)
    {
        return false;
    }
    let base = a.can_id & EXTENDED_MAX;
    let other = b.can_id & EXTENDED_MAX;
    match (a.filter, b.filter) {
        (Filter::Exact, Filter::Exact) => false,
        (Filter::Range(end), Filter::Range(other_end)) => base <= other_end && other <= end,
        (Filter::Mask(mask), Filter::Mask(other_mask)) => ((base ^ other) & mask & other_mask) == 0,
        (Filter::Range(end), Filter::Mask(mask)) => intersects_mask(base, end, other, mask),
        (Filter::Mask(mask), Filter::Range(end)) => intersects_mask(other, end, base, mask),
        (Filter::Exact, filter) => {
            (a_hrh != b_hrh || b.strict_against_exact) && filter_matches_exact(other, filter, base)
        }
        (filter, Filter::Exact) => {
            (a_hrh != b_hrh || a.strict_against_exact) && filter_matches_exact(base, filter, other)
        }
    }
}

pub(super) fn validate_receives(
    graph: &Graph,
    routes: &[super::routing::PduRoute],
    osek_nm: &[super::network_management::OsekNmChannel],
    all_rx: &[RxRouteCheck<'_>],
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut configured = BTreeSet::new();
    let mut metadata_pdus = BTreeSet::new();
    for route in routes
        .iter()
        .filter(|route| route.receive && route.cdd.is_some())
    {
        metadata_pdus.insert(route.pdu.as_str());
    }
    for nm in osek_nm {
        metadata_pdus.insert(nm.rx_pdu.as_str());
    }
    for pdu in containers(graph, "Pdu") {
        if value(graph, pdu, "MetaDataTypeRef", true).is_some()
            && !metadata_pdus.contains(graph.elements[pdu].object.as_str())
        {
            return Err(fail(graph, pdu, "CDD_METADATA"));
        }
    }
    for route in routes
        .iter()
        .filter(|route| route.receive)
        .filter_map(|route| route.cdd.as_ref())
    {
        configured.insert(graph.index(&route.can_if_pdu)?);
    }
    for nm in osek_nm {
        configured.insert(graph.index(&nm.receive.can_if_pdu)?);
    }
    let mut checked: BTreeMap<&str, Vec<(usize, &RxRouteCheck<'_>)>> = BTreeMap::new();
    for route in all_rx {
        let index = graph.index(route.can_if_pdu)?;
        let hrh = reference(graph, index, "CanIfRxPduHrhIdRef")
            .ok_or_else(|| fail(graph, index, "CANIF_RX_FILTER"))?;
        let siblings = checked.entry(route.channel).or_default();
        if siblings
            .iter()
            .any(|(prior_hrh, prior)| routes_conflict(prior, *prior_hrh, route, hrh))
        {
            return Err(fail(graph, index, "CANIF_RX_FILTER_CONFLICT"));
        }
        siblings.push((hrh, route));
    }
    let ranges: Vec<_> = containers(graph, "CanIfRxPduCanIdRange").collect();
    for index in containers(graph, "CanIfRxPduCfg") {
        if !configured.contains(&index)
            && (value(graph, index, "CanIfRxPduCanIdMask", false).is_some()
                || ranges.iter().any(|&entry| graph.within(entry, index)))
        {
            return Err(fail(graph, index, "CANIF_RX_FILTER"));
        }
    }
    for entry in containers(graph, "CanIfHrhRangeCfg") {
        hrh_range(graph, entry)?;
    }
    Ok(())
}
