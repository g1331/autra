//! Resolve summary inputs to Dem event indices before emitting the pre-compile tables.
use super::*;

#[derive(Clone, Debug)]
pub(in crate::integration) struct FiMContract {
    pub functions: Vec<(String, u16)>,
    pub links: BTreeSet<(usize, usize, String)>,
    pub dev_error_detect: bool,
    pub availability: bool,
    pub version: bool,
    pub triggered: bool,
}

pub(super) fn inspect(
    graph: &Graph,
    catalog: &crate::definitions::DefinitionCatalog,
    module: usize,
    dem: usize,
    events: &[DemEvent],
) -> Result<FiMContract, Vec<PlanDiagnostic>> {
    let invalid = |index| reject(graph, index, "FIM_CONFIGURATION");
    for reference in graph.descendants(module, "DEFINITION-REF") {
        if !catalog.is_builtin_definition(&graph.elements[reference].text) {
            return Err(invalid(reference));
        }
    }
    let containers = graph.descendants(module, "ECUC-CONTAINER-VALUE");
    let single = |kind| match select(graph, &containers, kind).as_slice() {
        [index] => Ok(*index),
        _ => Err(invalid(module)),
    };
    let general = single("FiMGeneral")?;
    let set = single("FiMConfigSet")?;
    let configs = graph.descendants(set, "ECUC-CONTAINER-VALUE");
    let flag = |key| match value(graph, general, key, false) {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        _ => Err(invalid(general)),
    };
    let limit = |field, count: usize| {
        if number(graph, general, field).is_some_and(|max| count > max as usize) {
            Err(invalid(general))
        } else {
            Ok(())
        }
    };
    let fids = select(graph, &configs, "FiMFID");
    let mut functions = Vec::new();
    let mut seen = BTreeSet::new();
    let mut names = BTreeSet::new();
    for &fid in &fids {
        let id = number(graph, fid, "FiMFunctionId")
            .and_then(|v| u16::try_from(v).ok())
            .ok_or_else(|| invalid(fid))?;
        let name = graph.text(fid, "SHORT-NAME").ok_or_else(|| invalid(fid))?;
        if !seen.insert(id) || !names.insert(super::super::component::c_name(name)) {
            return Err(reject(graph, fid, "FIM_DUPLICATE_FID"));
        }
        functions.push((name.to_owned(), id));
    }
    let dem_events = select(
        graph,
        &graph.descendants(dem, "ECUC-CONTAINER-VALUE"),
        "DemEventParameter",
    );
    let inputs = |owner, field| {
        values(graph, owner, field, true)
            .into_iter()
            .map(|path| {
                graph
                    .objects
                    .get(path)
                    .filter(|node| dem_events.contains(node))
                    .and_then(|node| number(graph, *node, "DemEventId"))
                    .and_then(|id| events.iter().position(|e| u32::from(e.id) == id))
                    .ok_or_else(|| reject(graph, owner, "FIM_EVENT_REFERENCE"))
            })
            .collect::<Result<BTreeSet<_>, _>>()
    };
    // A summary can only contain Dem events. This excludes nested and cyclic references.
    let mut summaries = BTreeMap::new();
    for summary in select(graph, &configs, "FiMSummaryEvent") {
        let ids = inputs(summary, "FiMInputEventRef")?;
        if ids.is_empty() {
            return Err(invalid(summary));
        }
        limit("FiMMaxInputEventsPerSummaryEvents", ids.len())?;
        summaries.insert(summary, ids);
    }
    limit("FiMMaxSummaryEvents", summaries.len())?;
    let rules = select(graph, &configs, "FiMInhibitionConfiguration");
    limit("FiMMaxFiMInhibitionConfigurations", rules.len())?;
    let mut links = BTreeSet::new();
    for rule in rules {
        let function = target(graph, rule, "FiMInhFunctionIdRef")
            .and_then(|idx| fids.iter().position(|i| *i == idx))
            .ok_or_else(|| reject(graph, rule, "FIM_FID_REFERENCE"))?;
        let mask = match value(graph, rule, "FiMInhInhibitionMask", false) {
            Some(
                m @ ("FIM_LAST_FAILED" | "FIM_NOT_TESTED" | "FIM_TESTED" | "FIM_TESTED_AND_FAILED"),
            ) => m,
            _ => return Err(invalid(rule)),
        };
        let mut ids = inputs(rule, "FiMInhEventRef")?;
        limit("FiMMaxEventsPerFidInhibitionConfiguration", ids.len())?;
        let refs = values(graph, rule, "FiMInhSumRef", true);
        limit("FiMMaxSumEventsPerFidInhibitionConfiguration", refs.len())?;
        for path in refs {
            let group = graph
                .objects
                .get(path)
                .and_then(|idx| summaries.get(idx))
                .ok_or_else(|| reject(graph, rule, "FIM_SUMMARY_REFERENCE"))?;
            ids.extend(group);
        }
        if ids.is_empty() {
            return Err(invalid(rule));
        }
        links.extend(
            ids.into_iter()
                .map(|event| (event, function, mask.to_owned())),
        );
    }
    if links.is_empty() || links.len() > u32::MAX as usize {
        return Err(invalid(set));
    }
    Ok(FiMContract {
        functions,
        links,
        dev_error_detect: flag("FiMDevErrorDetect")?,
        availability: flag("FiMAvailabilitySupport")?,
        version: flag("FiMVersionInfoApi")?,
        triggered: flag("FiMEventUpdateTriggeredByDem")?,
    })
}
