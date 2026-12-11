use super::configuration::EventAssignment;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic, short_name};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

// Static limits and identifier encodings of the selected native OS target.
const MAX_TASKS: usize = 16;
const MAX_PRIORITY: u32 = 30;
const MAX_ACTIVATIONS: u32 = 32;
const MAX_MODES: usize = 2;
const MAX_EXTERNAL_RESOURCES: usize = 8;
const SCHEDULER_ID: u8 = 7;
const MAX_INTERNAL_RESOURCES: usize = 2;
const MAX_ISR_PRIORITY: u8 = 31;
const INPUT_VECTOR: u8 = 30;
const MAX_ISRS: usize = 29;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Task {
    pub path: String,
    pub id: u8,
    pub priority: u8,
    pub activation: u8,
    pub nonpreemptive: bool,
    pub modes: u8,
    pub events: BTreeSet<String>,
    pub internal_resource: u8,
}

impl Task {
    pub(in crate::integration) fn symbol(&self) -> String {
        format!("OS_TASK_ID_{}", short_name(&self.path))
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct AppMode {
    pub path: String,
    pub bit: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Resource {
    pub path: Option<String>,
    pub id: u8,
    pub ceiling: u8,
    pub access: u16,
    pub isr_access: u32,
    pub link: Option<u8>,
    pub root_slot: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Isr {
    pub path: String,
    pub vector: u8,
    pub priority: u8,
    pub category1: bool,
}

impl Isr {
    pub(in crate::integration) fn symbol(&self) -> &str {
        short_name(&self.path)
    }

    pub(in crate::integration) fn handle(&self) -> String {
        format!("OS_ISR_ID_{}", self.symbol())
    }
}

impl Resource {
    pub(in crate::integration) fn symbol(&self) -> String {
        if self.id == SCHEDULER_ID {
            "RES_SCHEDULER".into()
        } else {
            format!(
                "OS_RESOURCE_ID_{}",
                short_name(self.path.as_deref().unwrap_or_default())
            )
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InternalResource {
    pub path: String,
    pub id: u8,
    pub ceiling: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OsTaskConfiguration {
    pub tasks: Vec<Task>,
    pub modes: Vec<AppMode>,
    pub isrs: Vec<Isr>,
    pub resources: Vec<Resource>,
    pub internal_resources: Vec<InternalResource>,
    pub use_res_scheduler: bool,
}

fn reject(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    let message = match code {
        "TASK_PROFILE" => {
            crate::product_message!("backend.integration.os_tasks.task_configuration")
        }
        "OS_DEFAULT_APP_MODE_REQUIRED" => {
            crate::product_message!("backend.integration.schedule.default_app_mode_required")
        }
        "OS_APP_MODE_CAPACITY" => {
            crate::product_message!("backend.integration.os_tasks.mode_capacity")
        }
        "OS_OWNER_AUTOSTART" => {
            crate::product_message!("backend.integration.os_tasks.owner_autostart")
        }
        "OS_TASK_CAPACITY" => crate::product_message!("backend.integration.os_tasks.task_capacity"),
        "OS_RESOURCE_CAPACITY" => {
            crate::product_message!("backend.integration.os_tasks.resource_capacity")
        }
        "OS_RESOURCE_LINK" => crate::product_message!("backend.integration.os_tasks.resource_link"),
        "OS_RESOURCE_PROFILE" => {
            crate::product_message!("backend.integration.os_tasks.resource_configuration")
        }
        "OS_TASK_RESOURCE" => crate::product_message!("backend.integration.os_tasks.task_resource"),
        "OS_ISR_RESOURCE" => crate::product_message!("backend.integration.os_tasks.isr_resource"),
        "OS_ISR_VECTOR" => crate::product_message!("backend.integration.os_tasks.isr_vector"),
        "OS_ISR_VECTOR_DUPLICATE" => {
            crate::product_message!("backend.integration.os_tasks.isr_vector_duplicate")
        }
        "OS_ISR_PRIORITY" => crate::product_message!("backend.integration.os_tasks.isr_priority"),
        "OS_ISR_CAPACITY" => crate::product_message!("backend.integration.os_tasks.isr_capacity"),
        "OS_OBJECT_UNUSED" => crate::product_message!("backend.integration.os_tasks.event_unused"),
        "EVENT_MASK" => crate::product_message!("backend.integration.os_tasks.event_mask"),
        "EVENT_MASK_SEARCH_LIMIT" => {
            crate::product_message!("backend.integration.os_tasks.event_mask_search_limit")
        }
        _ => {
            crate::product_message!("backend.integration.composition.contract_invalid", "code" => code)
        }
    };
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        message,
        crate::product_message!(
            "backend.integration.configuration.fixed_target_implementation_contract_required"
        ),
    )]
}

fn containers(graph: &Graph, kind: &str) -> Vec<usize> {
    let mut nodes: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect();
    nodes.sort_by_key(|index| &graph.elements[*index].object);
    nodes
}

pub(super) fn inspect(
    graph: &Graph,
    owner: usize,
) -> Result<OsTaskConfiguration, Vec<PlanDiagnostic>> {
    let mut mode_nodes = containers(graph, "OsAppMode");
    let default = mode_nodes
        .iter()
        .position(|index| graph.text(*index, "SHORT-NAME") == Some("OSDEFAULTAPPMODE"))
        .ok_or_else(|| {
            let index = mode_nodes.first().copied().unwrap_or(owner);
            reject(graph, index, "OS_DEFAULT_APP_MODE_REQUIRED")
        })?;
    mode_nodes.swap(0, default);
    if let Some(index) = mode_nodes.get(MAX_MODES) {
        return Err(reject(graph, *index, "OS_APP_MODE_CAPACITY"));
    }
    let modes: Vec<_> = mode_nodes
        .into_iter()
        .enumerate()
        .map(|(id, index)| AppMode {
            path: graph.elements[index].object.clone(),
            bit: 1 << id,
        })
        .collect();

    let mut task_nodes = containers(graph, "OsTask");
    task_nodes.retain(|index| *index != owner);
    task_nodes.insert(0, owner);
    if let Some(index) = task_nodes.get(MAX_TASKS) {
        return Err(reject(graph, *index, "OS_TASK_CAPACITY"));
    }
    let raw_priorities: Vec<_> = task_nodes
        .iter()
        .map(|index| {
            value(graph, *index, "OsTaskPriority", false)
                .and_then(crate::definitions::unsigned_integer)
                .ok_or_else(|| reject(graph, *index, "TASK_PROFILE"))
        })
        .collect::<Result<_, _>>()?;
    let ordered: BTreeSet<_> = raw_priorities.iter().copied().collect();
    // Keep the existing native priority values when all priorities already fit.
    // Otherwise use dense ranks, preserving strict order and equal priority.
    let fits_native = ordered
        .iter()
        .all(|value| (1..=MAX_PRIORITY).contains(value));
    let priorities: BTreeMap<_, _> = ordered
        .iter()
        .enumerate()
        .map(|(rank, value)| {
            let native = if fits_native { *value } else { rank as u32 + 1 };
            (*value, native as u8)
        })
        .collect();
    let mut tasks = Vec::new();
    for (id, (&index, priority)) in task_nodes.iter().zip(raw_priorities).enumerate() {
        let path = &graph.elements[index].object;
        let event_refs = values(graph, index, "OsTaskEventRef", true);
        let events: BTreeSet<String> = event_refs.iter().map(|path| (*path).into()).collect();
        if events.len() != event_refs.len()
            || events.len() > 32
            || events.iter().any(|path| {
                !graph
                    .objects
                    .get(path)
                    .is_some_and(|target| definition_is(graph, *target, "OsEvent"))
            })
        {
            return Err(reject(graph, index, "TASK_PROFILE"));
        }
        let activation = value(graph, index, "OsTaskActivation", false)
            .and_then(crate::definitions::unsigned_integer)
            .filter(|value| (1..=MAX_ACTIVATIONS).contains(value))
            .filter(|value| events.is_empty() || *value == 1)
            .ok_or_else(|| reject(graph, index, "TASK_PROFILE"))?;
        let nonpreemptive = match value(graph, index, "OsTaskSchedule", false) {
            Some("FULL") => false,
            Some("NON") => true,
            _ => return Err(reject(graph, index, "TASK_PROFILE")),
        };
        let autostart = task_autostart(graph, index, &modes)?;
        // The native input mailbox requires its sole owner in every mode.
        if index == owner && autostart != (1 << modes.len()) - 1 {
            return Err(reject(graph, index, "OS_OWNER_AUTOSTART"));
        }
        tasks.push(Task {
            path: path.clone(),
            id: id as u8,
            priority: priorities[&priority],
            activation: activation as u8,
            nonpreemptive,
            modes: autostart,
            events,
            internal_resource: 0,
        });
    }
    let use_res_scheduler = containers(graph, "OsOS").iter().any(|index| {
        matches!(
            value(graph, *index, "OsUseResScheduler", false),
            Some("true" | "1")
        )
    });
    let isrs = inspect_isrs(graph)?;
    let (resources, internal_resources) =
        resources(graph, &task_nodes, &mut tasks, &isrs, use_res_scheduler)?;
    Ok(OsTaskConfiguration {
        tasks,
        modes,
        isrs: isrs.into_iter().map(|(_, isr)| isr).collect(),
        resources,
        internal_resources,
        use_res_scheduler,
    })
}

fn inspect_isrs(graph: &Graph) -> Result<Vec<(usize, Isr)>, Vec<PlanDiagnostic>> {
    let mut vectors = BTreeSet::new();
    let mut isrs = Vec::new();
    let nodes = containers(graph, "OsIsr");
    if let Some(index) = nodes.get(MAX_ISRS) {
        return Err(reject(graph, *index, "OS_ISR_CAPACITY"));
    }
    for index in nodes {
        let integer = |parameter| {
            value(graph, index, parameter, false).and_then(crate::definitions::unsigned_integer)
        };
        let source = integer("AutraIsrSource");
        let vector = integer("AutraIsrVector")
            .or(source)
            .and_then(|value| u8::try_from(value).ok())
            .filter(|value| (2..32).contains(value) && *value != INPUT_VECTOR)
            .filter(|value| source.is_none_or(|source| source == u32::from(*value)))
            .ok_or_else(|| reject(graph, index, "OS_ISR_VECTOR"))?;
        if !vectors.insert(vector) {
            return Err(reject(graph, index, "OS_ISR_VECTOR_DUPLICATE"));
        }
        let priority = integer("AutraIsrPriority")
            .and_then(|value| u8::try_from(value).ok())
            .filter(|value| (1..=MAX_ISR_PRIORITY).contains(value))
            .ok_or_else(|| reject(graph, index, "OS_ISR_PRIORITY"))?;
        isrs.push((
            index,
            Isr {
                path: graph.elements[index].object.clone(),
                vector,
                priority,
                category1: value(graph, index, "OsIsrCategory", false) == Some("CATEGORY_1"),
            },
        ));
    }
    isrs.sort_by_key(|(_, isr)| isr.vector);
    Ok(isrs)
}

fn task_autostart(
    graph: &Graph,
    task: usize,
    modes: &[AppMode],
) -> Result<u8, Vec<PlanDiagnostic>> {
    let mut starts = graph
        .descendants(task, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "OsTaskAutostart"));
    let Some(start) = starts.next() else {
        return Ok(0);
    };
    let mut mask = 0;
    for reference in values(graph, start, "OsTaskAppModeRef", true) {
        let bit = modes
            .iter()
            .find(|mode| mode.path == reference && mask & mode.bit == 0)
            .ok_or_else(|| reject(graph, start, "TASK_PROFILE"))?
            .bit;
        mask |= bit;
    }
    if starts.next().is_some() || mask == 0 {
        return Err(reject(graph, start, "TASK_PROFILE"));
    }
    Ok(mask)
}

enum ResourceKind {
    Standard,
    Linked(usize),
    Internal,
}

fn resources(
    graph: &Graph,
    task_nodes: &[usize],
    tasks: &mut [Task],
    isrs: &[(usize, Isr)],
    scheduler: bool,
) -> Result<(Vec<Resource>, Vec<InternalResource>), Vec<PlanDiagnostic>> {
    let nodes = containers(graph, "OsResource");
    let scheduler_node = nodes
        .iter()
        .copied()
        .find(|index| graph.text(*index, "SHORT-NAME") == Some("RES_SCHEDULER"));
    let mut kinds = BTreeMap::new();
    for &index in &nodes {
        let kind = match value(graph, index, "OsResourceProperty", false) {
            _ if scheduler && Some(index) == scheduler_node => ResourceKind::Standard,
            Some("STANDARD") => ResourceKind::Standard,
            Some("INTERNAL") => ResourceKind::Internal,
            Some("LINKED") => {
                let target = value(graph, index, "OsResourceLinkedResourceRef", true)
                    .and_then(|path| graph.objects.get(path))
                    .filter(|target| nodes.contains(target))
                    .ok_or_else(|| reject(graph, index, "OS_RESOURCE_LINK"))?;
                ResourceKind::Linked(*target)
            }
            _ => return Err(reject(graph, index, "OS_RESOURCE_PROFILE")),
        };
        kinds.insert(index, kind);
    }
    let (internal, external): (Vec<_>, Vec<_>) = nodes
        .iter()
        .copied()
        .filter(|index| !(scheduler && Some(*index) == scheduler_node))
        .partition(|index| matches!(kinds[index], ResourceKind::Internal));
    if let Some(index) = internal.get(MAX_INTERNAL_RESOURCES) {
        return Err(reject(graph, *index, "OS_RESOURCE_CAPACITY"));
    }
    if let Some(index) = external.get(MAX_EXTERNAL_RESOURCES - usize::from(scheduler)) {
        return Err(reject(graph, *index, "OS_RESOURCE_CAPACITY"));
    }
    let mut access = BTreeMap::<usize, u16>::new();
    for (&index, task) in task_nodes.iter().zip(tasks.iter_mut()) {
        for path in values(graph, index, "OsTaskResourceRef", true) {
            let resource = graph
                .objects
                .get(path)
                .filter(|node| kinds.contains_key(node))
                .ok_or_else(|| reject(graph, index, "OS_TASK_RESOURCE"))?;
            let mask = access.entry(*resource).or_default();
            let bit = 1u16 << task.id;
            if *mask & bit != 0 {
                return Err(reject(graph, index, "OS_TASK_RESOURCE"));
            }
            *mask |= bit;
            if let Some(slot) = internal.iter().position(|node| node == resource) {
                if task.nonpreemptive || task.internal_resource != 0 {
                    return Err(reject(graph, index, "OS_TASK_RESOURCE"));
                }
                task.internal_resource = slot as u8 + 1;
            }
        }
    }
    let highest = tasks.iter().map(|task| task.priority).max().unwrap_or(1);
    let ceiling_for = |mask: u16| {
        tasks
            .iter()
            .filter(|task| mask & (1 << task.id) != 0)
            .map(|task| task.priority)
            .max()
    };
    let mut resources = Vec::new();
    let mut ids = BTreeMap::new();
    let mut slots = BTreeMap::new();
    if scheduler {
        resources.push(Resource {
            path: scheduler_node.map(|index| graph.elements[index].object.clone()),
            id: SCHEDULER_ID,
            ceiling: highest,
            access: tasks.iter().fold(0, |mask, task| mask | (1 << task.id)),
            isr_access: 0,
            link: None,
            root_slot: 0,
        });
        if let Some(index) = scheduler_node {
            ids.insert(index, SCHEDULER_ID);
            slots.insert(index, 0);
        }
    }
    let mut ordinary_ids = 0..SCHEDULER_ID;
    for &index in &external {
        let id = if Some(index) == scheduler_node {
            SCHEDULER_ID
        } else {
            ordinary_ids
                .next()
                .ok_or_else(|| reject(graph, index, "OS_RESOURCE_CAPACITY"))?
        };
        ids.insert(index, id);
        slots.insert(index, resources.len());
        resources.push(Resource {
            path: Some(graph.elements[index].object.clone()),
            id,
            ceiling: 0,
            access: access.get(&index).copied().unwrap_or_default(),
            isr_access: 0,
            link: None,
            root_slot: 0,
        });
    }
    let mut group_access = vec![0; resources.len()];
    let mut group_isr_access = vec![0; resources.len()];
    if scheduler {
        group_access[0] = resources[0].access;
    }
    for &index in &external {
        let slot = slots[&index];
        let mut root = index;
        for _ in 0..external.len() {
            let ResourceKind::Linked(target) = kinds[&root] else {
                break;
            };
            root = target;
        }
        if !matches!(kinds[&root], ResourceKind::Standard) {
            return Err(reject(graph, index, "OS_RESOURCE_LINK"));
        }
        let resource = &mut resources[slot];
        resource.root_slot = slots[&root];
        if let ResourceKind::Linked(target) = kinds[&index] {
            resource.link = Some(ids[&target]);
        }
        group_access[resource.root_slot] |= resource.access;
    }
    for (index, isr) in isrs {
        for path in values(graph, *index, "OsIsrResourceRef", true) {
            let slot = graph
                .objects
                .get(path)
                .and_then(|node| slots.get(node))
                .filter(|slot| !(isr.category1 || (scheduler && resources[**slot].root_slot == 0)))
                .ok_or_else(|| reject(graph, *index, "OS_ISR_RESOURCE"))?;
            let resource = &mut resources[*slot];
            let bit = 1u32 << isr.vector;
            if resource.isr_access & bit != 0 {
                return Err(reject(graph, *index, "OS_ISR_RESOURCE"));
            }
            resource.isr_access |= bit;
            group_isr_access[resource.root_slot] |= bit;
        }
    }
    for &index in &external {
        let resource = &mut resources[slots[&index]];
        let isr_mask = group_isr_access[resource.root_slot];
        resource.ceiling = isrs
            .iter()
            .filter(|(_, isr)| isr_mask & (1u32 << isr.vector) != 0)
            .map(|(_, isr)| isr.priority)
            .max()
            .or_else(|| ceiling_for(group_access[resource.root_slot]))
            .ok_or_else(|| reject(graph, index, "OS_RESOURCE_PROFILE"))?;
    }
    let mut internal_resources = Vec::new();
    for (slot, index) in internal.into_iter().enumerate() {
        let id = slot as u8 + 1;
        let mask = access.get(&index).copied().unwrap_or_default();
        let ceiling =
            ceiling_for(mask).ok_or_else(|| reject(graph, index, "OS_RESOURCE_PROFILE"))?;
        internal_resources.push(InternalResource {
            path: graph.elements[index].object.clone(),
            id,
            ceiling,
        });
    }

    Ok((resources, internal_resources))
}

struct Event {
    index: usize,
    access: u16,
    mask: u32,
}

enum MaskAllocationError {
    Conflict(usize),
    SearchLimit(usize),
}

fn assign_auto_masks(
    events: &mut [Event],
    used: &mut [u16; 32],
    remaining: &mut usize,
) -> Result<(), MaskAllocationError> {
    // Events are sorted by source path. min_by_key retains the first on ties.
    let Some((event, mut candidates)) = events
        .iter()
        .enumerate()
        .filter(|(_, event)| event.mask == 0)
        .map(|(index, event)| {
            let candidates = used.iter().enumerate().fold(0u32, |bits, (bit, tasks)| {
                bits | (u32::from(tasks & event.access == 0) << bit)
            });
            (index, candidates)
        })
        .min_by_key(|(_, candidates)| candidates.count_ones())
    else {
        return Ok(());
    };
    let Event { index, access, .. } = events[event];
    while candidates != 0 {
        let bit = candidates.trailing_zeros() as usize;
        let mask = 1u32 << bit;
        candidates &= !mask;
        // Identical occupancy gives identical constraints for every remaining event.
        if used[..bit].contains(&used[bit]) {
            continue;
        }
        if *remaining == 0 {
            return Err(MaskAllocationError::SearchLimit(index));
        }
        *remaining -= 1;
        used[bit] |= access;
        events[event].mask = mask;
        let result = assign_auto_masks(events, used, remaining);
        if result.is_ok() {
            return Ok(());
        }
        events[event].mask = 0;
        used[bit] &= !access;
        if matches!(result, Err(MaskAllocationError::SearchLimit(_))) {
            return result;
        }
    }
    Err(MaskAllocationError::Conflict(index))
}

pub(super) fn events(
    graph: &Graph,
    tasks: &[Task],
) -> Result<Vec<EventAssignment>, Vec<PlanDiagnostic>> {
    let mut nodes = Vec::new();
    let mut used = [0u16; 32];
    for index in containers(graph, "OsEvent") {
        let path = &graph.elements[index].object;
        let access = tasks
            .iter()
            .filter(|task| task.events.contains(path))
            .fold(0u16, |mask, task| mask | (1 << task.id));
        if access == 0 {
            return Err(reject(graph, index, "OS_OBJECT_UNUSED"));
        }
        let explicit = value(graph, index, "OsEventMask", false)
            .map(|text| {
                text.parse::<u32>()
                    .ok()
                    .filter(|mask| mask.count_ones() == 1)
                    .ok_or_else(|| reject(graph, index, "EVENT_MASK"))
            })
            .transpose()?;
        if let Some(mask) = explicit {
            let slot = &mut used[mask.trailing_zeros() as usize];
            if *slot & access != 0 {
                return Err(reject(graph, index, "EVENT_MASK"));
            }
            *slot |= access;
        }
        nodes.push(Event {
            index,
            access,
            mask: explicit.unwrap_or_default(),
        });
    }
    // The finite search distinguishes a proven conflict from a budget cutoff.
    let mut remaining = 16_384;
    assign_auto_masks(&mut nodes, &mut used, &mut remaining).map_err(|error| match error {
        MaskAllocationError::Conflict(index) => reject(graph, index, "EVENT_MASK"),
        MaskAllocationError::SearchLimit(index) => reject(graph, index, "EVENT_MASK_SEARCH_LIMIT"),
    })?;
    Ok(nodes
        .into_iter()
        .enumerate()
        .map(|(handle, event)| EventAssignment {
            path: graph.elements[event.index].object.clone(),
            handle: handle as u16,
            mask: event.mask,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_event_with_one_available_bit_is_allocated_before_first_path() {
        // Sorted paths: AFirst belongs to A, ZShared belongs to both A and B.
        let mut events = [
            Event {
                index: 0,
                access: 0b01,
                mask: 0,
            },
            Event {
                index: 1,
                access: 0b11,
                mask: 0,
            },
        ];
        // B has explicit events on bits 1 through 31.
        let mut used = [0b10; 32];
        used[0] = 0;
        assert!(assign_auto_masks(&mut events, &mut used, &mut 8).is_ok());
        assert_eq!(events.map(|event| event.mask), [2, 1]);
        assert_eq!(used[0], 0b11);
        assert_eq!(used[1], 0b11);
        assert!(used[2..].iter().all(|&mask| mask == 0b10));
    }

    #[test]
    fn equal_candidate_counts_can_require_backtracking() {
        // All three events share one task. The extra task for the first event
        // allows bits 0/1, while the extra task for the others allows bits 0/2.
        let mut events = [
            Event {
                index: 0,
                access: 0b011,
                mask: 0,
            },
            Event {
                index: 1,
                access: 0b101,
                mask: 0,
            },
            Event {
                index: 2,
                access: 0b101,
                mask: 0,
            },
        ];
        let mut used = [0b001; 32];
        used[..3].copy_from_slice(&[0, 0b100, 0b010]);
        let mut remaining = 2;
        assert!(matches!(
            assign_auto_masks(&mut events, &mut used, &mut remaining),
            Err(MaskAllocationError::SearchLimit(0))
        ));
        assert!(events.iter().all(|event| event.mask == 0));
        assert_eq!(&used[..3], &[0, 0b100, 0b010]);
        assert!(assign_auto_masks(&mut events, &mut used, &mut 8).is_ok());
        assert_eq!(events.map(|event| event.mask), [2, 1, 4]);
    }
}
