use super::c_layout::{self, Item};
use super::component::c_name;
use super::{DiagnosticCategory, PlanDiagnostic, ValidatedIntegrationPlan};
use crate::integration::inspect::os_timing::{
    Action, Autostart, COUNTER_CONVERSIONS, OsTimingConfiguration,
};
use crate::resources::AssetInventory;
use crate::target::BuildTarget;
use crate::{GenerationPreview, GenerationReport, generator};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// A complete deterministic source project from the same validated plan.
/// No unchecked constructor or caller-supplied source replacements exist.
pub struct EcuIntegrationFiles {
    files: Vec<(String, Vec<u8>)>,
}
impl EcuIntegrationFiles {
    pub fn files(&self) -> &[(String, Vec<u8>)] {
        &self.files
    }
    pub fn preview(
        &self,
        output: &Path,
    ) -> Result<GenerationPreview, crate::message::LocalizedText> {
        generator::output::preview_prepared(&self.files, output)
    }
    pub fn generate_previewed(
        &self,
        output: &Path,
        revision: &str,
    ) -> Result<GenerationReport, crate::message::LocalizedText> {
        generator::output::generate_prepared(self.files.clone(), output, Some(revision))
    }
}

pub(in crate::integration) fn reject(
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    vec![PlanDiagnostic {
        category: DiagnosticCategory::Tool,
        code: "ECU_SOURCE_CLOSURE".into(),
        file: None,
        object: None,
        message,
        remedy: crate::product_message!(
            "backend.integration.ecu.generation_identity_contract_repair_required"
        ),
    }]
}

impl ValidatedIntegrationPlan {
    /// Every caller-owned producer is derived from the actual trusted symbol owner.
    /// The generated no-event Dcm service bridge is not a caller source slot.
    pub fn application_slot_descriptors(
        &self,
    ) -> Result<Vec<generator::delivery::ApplicationSlotDescriptor>, Vec<PlanDiagnostic>> {
        let composition = self.description().composition.as_ref().ok_or_else(|| {
            reject(crate::product_message!(
                "backend.integration.composition.consumer_unsupported"
            ))
        })?;
        Ok(application_slots(composition, &self.description().symbols))
    }

    /// Trusted create-only seed; never merges with or overwrites a user source.
    pub fn application_seed_files(&self) -> Result<Vec<(String, Vec<u8>)>, Vec<PlanDiagnostic>> {
        let composition = self.description().composition.as_ref().ok_or_else(|| {
            reject(crate::product_message!(
                "backend.integration.composition.consumer_unsupported"
            ))
        })?;
        // The reference shape gets the echo application the independent
        // verifier checks; any other shape gets neutral entry points.
        let reference = super::handoff::reference_shape(self);
        let mut files = Vec::new();
        for slot in self.application_slot_descriptors()? {
            let component = composition
                .components
                .iter()
                .find(|component| component.component == slot.component_path)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&slot.component_path))?;
            let source_path = slot
                .source_paths
                .first()
                .ok_or_else(|| PlanDiagnostic::plan_premise(&slot.component_path))?;
            let scope = c_name(super::short_name(&component.component));
            let mut source = format!(
                r#"/** @file User-owned application entry points. */
#include "{}"
"#,
                component.header.trim_start_matches("include/")
            );
            if reference.is_some() {
                source.push_str(&format!(
 r#"{start_var_cleared_unspecified}/* Last value committed from the receive port; the DID reports it. */
static uint32 committed {scope}_SEC_VAR_CLEARED_UNSPECIFIED;
{stop_var_cleared_unspecified}"#,
start_var_cleared_unspecified = c_layout::section(&scope, &scope, "VAR_CLEARED_UNSPECIFIED", true), stop_var_cleared_unspecified = c_layout::section(&scope, &scope, "VAR_CLEARED_UNSPECIFIED", false)));
            }
            source.push_str(&c_layout::section(&scope, &scope, "CODE", true));
            for symbol in self
                .description()
                .symbols
                .iter()
                .filter(|symbol| symbol.definition_owner == *source_path)
            {
                let mut parameters: Vec<String> = symbol
                    .arguments
                    .iter()
                    .map(|argument| c_layout::parameter(&argument.native_type, &argument.name))
                    .collect();
                if parameters.is_empty() {
                    parameters.push("void".into());
                }
                let head = c_layout::signature(
                    &format!("{scope}_SEC_CODE {}", symbol.return_type),
                    &symbol.symbol,
                    &parameters,
                    "",
                    true,
                );
                if symbol.arguments.is_empty()
                    && reference
                        .as_ref()
                        .is_none_or(|shape| shape.periodic_symbol != symbol.symbol)
                {
                    source.push_str(&format!("{}\n", c_layout::short_function(&head, "")));
                    continue;
                }
                source.push_str(&format!(
                    r#"{head}
{{
"#
                ));
                if let Some(shape) = reference
                    .as_ref()
                    .filter(|shape| shape.periodic_symbol == symbol.symbol)
                {
                    // RTE_E_MAX_AGE_EXCEEDED still delivers the last received
                    // value (SWS_Rte_02703); RTE_E_NEVER_RECEIVED does not.
                    source.push_str(&format!(
                        r#"    uint32 value = committed;
    const Std_ReturnType status = {}(&value);
    if ((status == RTE_E_OK) || (status == RTE_E_MAX_AGE_EXCEEDED))
    {{
        committed = value;
        (void){}(value);
    }}
}}
"#,
                        shape.read.api_symbol, shape.write.api_symbol
                    ));
                    continue;
                }
                if let (Some(_), [argument]) = (&reference, symbol.arguments.as_slice())
                    && argument.direction == "OUT"
                    && argument.native_type != "uint32 *"
                {
                    // The application DID reports the committed value big-endian.
                    for (index, shift) in ["24u", "16u", "8u", ""].iter().enumerate() {
                        let value = if shift.is_empty() {
                            "committed".to_owned()
                        } else {
                            format!("(committed >> {shift})")
                        };
                        source.push_str(&format!(
                            "    {}[{index}] = (uint8){value};\n",
                            argument.name
                        ));
                    }
                    if symbol.return_type != "void" {
                        source.push_str("    return E_OK;\n");
                    }
                    source.push_str("}\n");
                    continue;
                }
                for argument in &symbol.arguments {
                    if argument.direction != "OUT" {
                        source.push_str(&format!("    (void){};\n", argument.name));
                    } else if argument.native_type.ends_with('*') {
                        source.push_str(&format!("    *{} = 0u;\n", argument.name));
                    } else {
                        let is_did_read = argument.native_type.starts_with("Dcm_DataElement_")
                            || symbol
                                .consumers
                                .iter()
                                .any(|consumer| consumer.contains("DataServices_"));
                        let length = composition
                            .types
                            .iter()
                            .find(|ty| ty.symbol == argument.native_type)
                            .and_then(|ty| ty.array_length)
                            .unwrap_or(4);
                        if is_did_read {
                            source.push_str(
                                "    /* Example zero-fill placeholder: replace with actual DID response bytes and return E_OK. */\n",
                            );
                        } else {
                            source.push_str(
                                "    /* Example zero-fill placeholder: replace with actual output bytes and return E_OK. */\n",
                            );
                        }
                        if length <= 8 {
                            for index in 0..length {
                                source.push_str(&format!("    {}[{index}] = 0u;\n", argument.name));
                            }
                        } else {
                            source.push_str(&format!(
                                "    for (uint32 index = 0u; index < {length}u; ++index)\n    {{\n        {}[index] = 0u;\n    }}\n",
                                argument.name
                            ));
                        }
                    }
                }
                if symbol.return_type != "void" {
                    source.push_str("    return E_OK;\n");
                }
                source.push_str("}\n");
            }
            source.push_str(&c_layout::section(&scope, &scope, "CODE", false));
            files.push((
                source_path.clone(),
                c_layout::normalize_c_formatting(&source).into_bytes(),
            ));
        }
        Ok(files)
    }

    pub fn ecu_handoff_files(
        &self,
        target: BuildTarget,
    ) -> Result<EcuIntegrationFiles, Vec<PlanDiagnostic>> {
        let project = crate::prepare_ecu_project(self, target, true)?;
        Ok(EcuIntegrationFiles {
            files: project.into_files(),
        })
    }

    pub fn ecu_integration_files(
        &self,
        target: BuildTarget,
    ) -> Result<EcuIntegrationFiles, Vec<PlanDiagnostic>> {
        let project = crate::prepare_ecu_project(self, target, false)?;
        Ok(EcuIntegrationFiles {
            files: project.into_files(),
        })
    }

    pub(crate) fn render_ecu_sources_for_mode(
        &self,
        target: BuildTarget,
        delivery_mode: crate::arxml::DeliveryMode,
    ) -> Result<(super::outputs::EcuFiles, String), Vec<PlanDiagnostic>> {
        super::ecu_config::files(self, target, delivery_mode)
    }
}

/// The same delivery selection drives rendering, provenance and ledger checks:
/// the shared ECU driver/OS/kernel plus the mainline BSW and MCAL, each delivered
/// verbatim. Template assets reach the package only through their emitter.
pub(crate) fn source_assets(
    target: BuildTarget,
) -> Result<BTreeMap<String, &'static crate::resources::AssetEntry>, crate::LocalizedText> {
    let inventory = AssetInventory::embedded();
    let mut files = BTreeMap::new();
    for asset in inventory
        .selected(target)
        .filter(|asset| super::outputs::template_of(asset).is_none())
    {
        files.insert(crate::prepared::deliver_path(asset)?, asset);
    }
    Ok(files)
}

pub(in crate::integration) fn application_slots(
    composition: &super::composition::CompositionContract,
    symbols: &[super::catalog::SymbolContract],
) -> Vec<generator::delivery::ApplicationSlotDescriptor> {
    let mut slots = Vec::new();
    for component in composition.component_types() {
        let source = format!(
            "application/{}.c",
            c_name(super::short_name(&component.component))
        );
        let entries: Vec<_> = symbols
            .iter()
            .filter(|symbol| symbol.definition_owner == source)
            .map(|symbol| symbol.symbol.clone())
            .collect();
        if !entries.is_empty() {
            slots.push(generator::delivery::ApplicationSlotDescriptor {
                producer_slot: format!("{}:{}", super::PROFILE, component.instance),
                component_path: component.component.clone(),
                source_paths: vec![source],
                generated_headers: vec![
                    component.header.clone(),
                    "include/Rte.h".into(),
                    "include/Rte_Type.h".into(),
                ],
                entry_symbols: entries,
            });
        }
    }
    slots
}

/// Structural ownership proof only. This neither authorizes extension catalogs
/// nor substitutes for native definition validation and regenerated-byte checks.
pub(crate) fn application_slots_from_sources(
    sources: &[super::InputSource],
) -> Result<Vec<generator::delivery::ApplicationSlotDescriptor>, Vec<PlanDiagnostic>> {
    let catalog = crate::definitions::DefinitionCatalog::builtin().map_err(reject)?;
    let graph = super::graph::Graph::from_catalog_target_scope(sources, &catalog)?;
    // Only the structural application/instance consumers participate here.
    // Unrelated ECUC modules and their extension definitions are not authorized
    // by an ownership proof; native preparation checks them separately.
    let rte_instances: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| super::schedule::definition_is(&graph, *index, "RteSwComponentInstance"))
        .collect();
    let mut pending = graph.of_kind("SYSTEM");
    let mut visited = std::collections::BTreeSet::new();
    let mut consumers = std::collections::BTreeSet::new();
    // The only ECUC reference used for application identity is the actual
    // RteSwComponentInstance -> composition prototype binding. Its definition
    // identity selects this field; no extension definition is accepted here.
    for root in &rte_instances {
        for value in graph.descendants(*root, "ECUC-REFERENCE-VALUE") {
            if graph.text(value, "DEFINITION-REF").is_some_and(|definition| {
                definition == "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteSoftwareComponentInstanceRef"
            }) {
                consumers.extend(graph.descendants(value, "VALUE-REF"));
            }
        }
    }
    while let Some(index) = pending.pop() {
        if !visited.insert(index) {
            continue;
        }
        let element = &graph.elements[index];
        if element.tag.starts_with("ECUC-") {
            continue;
        }
        consumers.insert(index);
        pending.extend(element.children.iter().copied());
        if element.attributes.contains_key("DEST") {
            pending.extend(graph.objects.get(&element.text).copied());
        }
    }
    let references = graph.reference_diagnostics_for_indices(&consumers);
    if !references.is_empty() {
        return Err(references);
    }
    let composition = super::composition::inspect_ownership(&graph)?;
    Ok(application_slots(
        &composition,
        &super::composition::symbols(&composition),
    ))
}

/// Shared OS producer for both validated application profiles. Its inputs are
/// the checked counter/task/event contract, never caller-provided C fragments.
pub(in crate::integration) struct OsGeneration {
    pub counter_symbol: String,
    pub task_symbol: String,
}

fn counter_conversions(counter_name: &str, tick_ns: u32) -> (String, String) {
    let mut conversions = String::new();
    let mut conversion_macros = String::new();
    for (unit, function, divisor) in COUNTER_CONVERSIONS {
        let result = if tick_ns.is_multiple_of(divisor) {
            format!("(PhysicalTimeType)ticks * UINT64_C({})", tick_ns / divisor)
        } else if divisor.is_multiple_of(tick_ns) {
            format!("(PhysicalTimeType)ticks / UINT64_C({})", divisor / tick_ns)
        } else {
            format!("((PhysicalTimeType)ticks * UINT64_C({tick_ns})) / UINT64_C({divisor})")
        };
        let function = format!("Os_TicksTo{function}_{counter_name}");
        let head = c_layout::signature(
            "static inline PhysicalTimeType",
            &function,
            &["TickType ticks".to_owned()],
            "",
            false,
        );
        conversions.push_str(&format!(
            r#"/** Convert the selected Counter ticks to {unit} (SWS_Os_00393).
 * @param[in] ticks Tick count from zero through UINT32_MAX; evaluated once.
 * @return PhysicalTimeType in {unit}; fractional results truncate toward zero.
 * Preconditions: None; the validated resolution prevents overflow.
 * Context: any context, including inside exclusive areas.
 * Reentrancy: reentrant; no state is accessed.
 * Ownership: no storage is borrowed or retained.
 */
{head}
{{
    return {result};
}}

"#
        ));
        conversion_macros.push_str(&format!(
            r#"/** Convert ticks to {unit} (SWS_Os_00393); argument evaluated once.
 * MR12 RULE 2.5 VIOLATION: SWS_Os_00393 requires this macro even when unused.
 * @param[in] ticks Tick count from zero through UINT32_MAX.
 * @return PhysicalTimeType in {unit}; integer seconds truncate toward zero.
 * Preconditions: None; the validated resolution prevents overflow.
 * Context: any context, including inside exclusive areas.
 * Reentrancy: reentrant; no state is accessed.
 * Ownership: no storage is borrowed or retained.
 */
"#
        ));
        conversion_macros.push_str(&c_layout::defines(&[(
            format!("OS_TICKS2{unit}_{counter_name}(ticks)"),
            format!("({function}((ticks)))"),
        )]));
    }
    (conversions, conversion_macros)
}

pub(in crate::integration) fn configure_os(
    plan: &super::PlanDescription,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<OsGeneration, Vec<PlanDiagnostic>> {
    let counters = &plan.schedule.timing.counters;
    let counter_symbol = counters[0].symbol();
    let mut conversions = String::new();
    let mut conversion_macros = String::new();
    let mut macros = String::new();
    for counter in counters {
        if let Some(tick_ns) = counter.tick_nanoseconds {
            let (functions, defines) =
                counter_conversions(super::short_name(&counter.path), tick_ns);
            conversions.push_str(&functions);
            conversion_macros.push_str(&defines);
        }
        let entries = counter.macros();
        let retained = entries[1..]
            .iter()
            .map(|(name, _)| name.as_str())
            .collect::<Vec<_>>();
        macros.push_str(&c_layout::retained_defines(
            &entries,
            "Counter config.",
            &retained,
        ));
    }
    let counter_header = format!(
        r#"/** @file Generated Counter time conversions (SWS_Os_00393).
 * Argument: a TickType value in 0..UINT32_MAX; evaluated once.
 * Result: PhysicalTimeType. Integer seconds truncate toward zero.
 * The largest nanosecond result fits uint64 without overflow.
 */
{guard_start}{includes}#include "Os_Types.h"
{public_macros}{conversion_macros}
{macros}{functions}{conversions}
#endif
"#,
        guard_start = c_layout::header_start("AUTOSAR_GENERATED_OS_COUNTER_H"),
        includes = c_layout::banner("Includes"),
        public_macros = c_layout::banner("Public Macros"),
        functions = c_layout::banner("Public Functions & Callbacks"),
    );
    outputs.emit_all("os-service", super::os_service::files(plan, delivery_mode)?)?;
    let counter_path = if delivery_mode.is_config_only() {
        "generated/os/include/Os_Counter.h"
    } else {
        "include/Os_Counter.h"
    };
    outputs.emit(super::outputs::OS, counter_path, counter_header)?;
    let os_value = |parameter: &str| {
        plan.configuration.iter().find_map(|record| {
            record.parameters.iter().find_map(|(name, values)| {
                name.ends_with(parameter)
                    .then(|| values.first().map(String::as_str))
                    .flatten()
            })
        })
    };
    let extended_status = os_value("/OsStatus").unwrap_or("EXTENDED") == "EXTENDED";
    // SWS_Os_00439: the OIL-like switches select the OSError macros of the ErrorHook.
    let error_access = |macro_name: &str, parameter: &str| {
        let value = if matches!(os_value(parameter), Some("true" | "1")) {
            "STD_ON"
        } else {
            "STD_OFF"
        };
        (
            format!(
                r#"#ifndef {macro_name}
#define {macro_name} STD_ON
#endif"#
            ),
            format!(
                r#"#if defined({macro_name}) && ({macro_name} != {value})
#error {} differs from the validated plan
#endif
#ifndef {macro_name}
/** ECUC {parameter}; generated from the validated OS plan. */
#define {macro_name} {value}
#endif"#,
                &parameter[1..]
            ),
        )
    };
    let service_id = error_access("OS_USE_GET_SERVICE_ID", "/OsUseGetServiceId");
    let parameter_access = error_access("OS_USE_PARAMETER_ACCESS", "/OsUseParameterAccess");
    let status = if extended_status {
        r#"#if defined(OS_STATUS_EXTENDED) && (OS_STATUS_EXTENDED != 1)
#error OsStatus differs from the validated plan
#endif
#ifndef OS_STATUS_EXTENDED
/** ECUC OsStatus; generated Extended Status selection. */
#define OS_STATUS_EXTENDED STD_ON
#endif"#
    } else {
        r#"#if defined(OS_STATUS_EXTENDED) && (OS_STATUS_EXTENDED != 0)
#error OsStatus differs from the validated plan
#endif
#ifndef OS_STATUS_EXTENDED
/** ECUC OsStatus; generated Standard Status selection. */
#define OS_STATUS_EXTENDED STD_OFF
#endif"#
    };
    let os = &plan.schedule.os;
    let task_symbol = os.tasks[0].symbol();
    let mut handles = format!("#define {task_symbol} 0u /**< Generated owner task handle. */\n");
    handles.push_str(&c_layout::commented_defines(
        &os.isrs
            .iter()
            .map(|isr| (isr.handle(), format!("{}u", isr.vector)))
            .collect::<Vec<_>>(),
        "Configured ISR vector (also the source ID for Category 2).",
    ));
    for task in &os.tasks[1..] {
        handles.push_str(&format!(
            "#define {} {}u /**< Configured task handle. */\n",
            task.symbol(),
            task.id
        ));
    }
    for mode in &os.modes[1..] {
        handles.push_str(&format!(
            "#define OS_APP_MODE_{} {}u /**< Configured startup mode. */\n",
            super::short_name(&mode.path),
            mode.bit
        ));
    }
    for resource in &os.resources {
        let symbol = resource.symbol();
        if symbol != "RES_SCHEDULER" {
            handles.push_str(&format!(
                "#define {symbol} {}u /**< Configured resource handle. */\n",
                resource.id
            ));
        }
    }
    for resource in &os.internal_resources {
        handles.push_str(&format!(
            "#define OS_INTERNAL_RESOURCE_ID_{} {}u /**< Internal resource ID. */\n",
            super::short_name(&resource.path),
            resource.id
        ));
    }
    for event in &plan.events {
        if os.tasks[1..]
            .iter()
            .any(|task| task.events.contains(&event.path))
        {
            handles.push_str(&format!(
                "#define OS_EVENT_MASK_{} {}u /**< Configured task event. */\n",
                super::short_name(&event.path),
                event.mask
            ));
        }
    }
    handles.push_str(&c_layout::required_defines(
        &counters
            .iter()
            .flat_map(|counter| &counter.constants)
            .map(|constant| {
                (
                    super::short_name(&constant.path),
                    format!("UINT64_C({})", constant.ticks),
                )
            })
            .collect::<Vec<_>>(),
        "Configured time constant in Counter ticks.",
        "ECUC_Os_00386",
    ));
    for (prefix, paths) in [
        (
            "OS_ALARM_ID",
            plan.schedule
                .timing
                .alarms
                .iter()
                .map(|alarm| alarm.path.as_str())
                .collect::<Vec<_>>(),
        ),
        (
            "OS_SCHEDULE_TABLE_ID",
            plan.schedule
                .timing
                .tables
                .iter()
                .map(|table| table.path.as_str())
                .collect(),
        ),
    ] {
        for (id, path) in paths.into_iter().enumerate() {
            handles.push_str(&c_layout::commented_defines(
                &[(
                    format!("{prefix}_{}", super::short_name(path)),
                    format!("{id}u"),
                )],
                "Configured OS timing object handle.",
            ));
        }
    }
    let path = if delivery_mode.is_config_only() {
        "generated/os/include/Os_Cfg.h"
    } else {
        "include/Os_Cfg.h"
    };
    let configuration = super::outputs::render(
        outputs.template(super::outputs::OS, path)?,
        path,
        &[
            super::outputs::Edit::Once(
                "#include \"Os_Version.h\"\n#include \"Std_Types.h\"\n",
                &format!(
                    "{}#include \"Os_Version.h\"\n#include \"Std_Types.h\"\n#include \"Os_Counter.h\"\n{}",
                    c_layout::banner("Includes"),
                    c_layout::banner("Version Checks")
                ),
            ),
            super::outputs::Edit::Once(
                "/* Both status modes",
                &format!("{}/* Both status modes", c_layout::banner("Public Macros")),
            ),
            super::outputs::Edit::Once(
                r#"#ifndef OS_STATUS_EXTENDED
#define OS_STATUS_EXTENDED STD_ON
#endif"#,
                status,
            ),
            super::outputs::Edit::Once(&service_id.0, &service_id.1),
            super::outputs::Edit::Once(&parameter_access.0, &parameter_access.1),
            super::outputs::Edit::BeforeGuardEnd(&handles),
        ],
    )?;
    outputs.emit_rendered(super::outputs::OS, path, configuration)?;
    Ok(OsGeneration {
        counter_symbol,
        task_symbol,
    })
}

pub(in crate::integration) const ECU_CONFIG: &str = "src/Ecu_Config.c";

fn row<const N: usize>(fields: [String; N]) -> Item {
    Item::Row(fields.into_iter().collect())
}

fn callback_symbol(action: &Action) -> Option<&str> {
    match action {
        Action::Callback { symbol } => Some(symbol),
        _ => None,
    }
}

fn action_fields(
    plan: &super::PlanDescription,
    action: &Action,
) -> Result<[String; 3], Vec<PlanDiagnostic>> {
    let fields = match action {
        Action::ActivateTask { task } => ("OS_ALARM_ACTIVATE", *task, 0),
        Action::SetEvent { task, event } => ("OS_ALARM_EVENT", *task, plan.event_mask(event)?),
        Action::Callback { .. } => ("OS_ALARM_CALLBACK", 0, 0),
        Action::IncrementCounter { .. } => ("OS_ALARM_INCREMENT_COUNTER", 0, 0),
    };
    Ok([
        fields.0.into(),
        format!("{}u", fields.1),
        format!("{}u", fields.2),
    ])
}

fn start_fields(start: Option<&Autostart>) -> [String; 3] {
    let (modes, absolute, start) = start.map_or((0, false, 0), |s| (s.modes, s.absolute, s.start));
    [
        format!("{modes}u"),
        format!("{}u", u8::from(absolute)),
        format!("{start}u"),
    ]
}

fn timing_objects(
    plan: &super::PlanDescription,
    timing: &OsTimingConfiguration,
) -> Result<Vec<String>, Vec<PlanDiagnostic>> {
    let mut objects = Vec::new();
    if !timing.alarms.is_empty() {
        let mut alarms = Vec::new();
        for alarm in &timing.alarms {
            let [action, task, event] = action_fields(plan, &alarm.action)?;
            let [modes, absolute, start] = start_fields(alarm.autostart.as_ref());
            let callback =
                callback_symbol(&alarm.action).map_or_else(|| "NULL".into(), |s| format!("&{s}"));
            let increment = match alarm.action {
                Action::IncrementCounter { counter } => {
                    timing.counters[usize::from(counter)].symbol()
                }
                _ => "0u".into(),
            };
            alarms.push(row([
                format!("OS_ALARM_ID_{}", super::short_name(&alarm.path)),
                timing.counters[usize::from(alarm.counter)].symbol(),
                action,
                task,
                event,
                callback,
                modes,
                absolute,
                start,
                format!("{}u", alarm.cycle),
                increment,
            ]));
        }
        objects.push(c_layout::labeled_initializer(
            "OS_MEMMAP static const Os_AlarmConfigType configured_alarms[]",
            "",
            &alarms,
            &[
                "id",
                "counter",
                "action",
                "task",
                "event",
                "callback",
                "autostart_modes",
                "absolute",
                "start",
                "cycle",
                "increment_counter",
            ],
        ));
    }
    let mut table_entries = Vec::new();
    for (id, table) in timing.tables.iter().enumerate() {
        let mut points = Vec::new();
        for (index, point) in table.points.iter().enumerate() {
            let name = format!("table_actions_{id}_{index}");
            let actions = point
                .actions
                .iter()
                .map(|action| action_fields(plan, action).map(row))
                .collect::<Result<Vec<_>, _>>()?;
            objects.push(c_layout::labeled_initializer(
                &format!("OS_MEMMAP static const Os_ExpiryActionType {name}[]"),
                "",
                &actions,
                &["action", "task", "event"],
            ));
            points.push(row([
                format!("UINT64_C({})", point.offset),
                name,
                format!("{}u", actions.len()),
            ]));
        }
        objects.push(c_layout::labeled_initializer(
            &format!("OS_MEMMAP static const Os_ExpiryPointType table_points_{id}[]"),
            "",
            &points,
            &["offset", "actions", "action_count"],
        ));
        let [modes, absolute, start] = start_fields(table.autostart.as_ref());
        table_entries.push(row([
            format!("OS_SCHEDULE_TABLE_ID_{}", super::short_name(&table.path)),
            timing.counters[usize::from(table.counter)].symbol(),
            format!("UINT64_C({})", table.duration),
            format!("table_points_{id}"),
            format!("{}u", points.len()),
            format!("{}u", u8::from(table.repeating)),
            "OS_SCHEDULE_SYNC_NONE".into(),
            modes,
            absolute,
            start,
        ]));
    }
    if !table_entries.is_empty() {
        objects.push(c_layout::labeled_initializer(
            "OS_MEMMAP static const Os_ScheduleTableConfigType schedule_tables[]",
            "",
            &table_entries,
            &[
                "id",
                "counter",
                "duration",
                "points",
                "point_count",
                "repeating",
                "synchronization",
                "autostart_modes",
                "absolute",
                "start",
            ],
        ));
    }
    Ok(objects)
}

/// Emit the real OS task/counter/alarm/table configuration once for either
/// application profile. The remaining BSW portion is supplied by its producer.
pub(in crate::integration) fn os_configuration(
    plan: &super::PlanDescription,
    outputs: &mut super::outputs::EcuOutputs,
    counter_symbol: &str,
    task_symbol: &str,
) -> Result<String, Vec<PlanDiagnostic>> {
    let timing = &plan.schedule.timing;
    let binding = "src/Os_Arti.c";
    let (description, binding_text) =
        super::arti::files(plan, outputs.template(super::outputs::ARTI, binding)?)?;
    outputs.emit(
        super::outputs::ARTI,
        "generated/descriptions/Os_Arti.arxml",
        description,
    )?;
    outputs.emit_rendered(super::outputs::ARTI, binding, binding_text)?;
    let mut objects = timing_objects(plan, timing)?;
    let os = &plan.schedule.os;
    let resource_items = |resource: &crate::integration::inspect::os_tasks::Resource| {
        vec![
            resource.symbol(),
            format!("{}u", resource.ceiling),
            format!("{}u", resource.access),
            format!("UINT32_C({})", resource.isr_access),
            format!("{}u", u8::from(resource.link.is_some())),
            format!("{}u", resource.link.unwrap_or(0)),
        ]
    };
    let resources = match os.resources.as_slice() {
        [] => "NULL",
        [resource] if os.use_res_scheduler => {
            let items = resource_items(resource)
                .into_iter()
                .map(Item::Value)
                .collect::<Vec<_>>();
            objects.push(c_layout::labeled_initializer(
                "OS_MEMMAP static const Os_ResourceConfigType scheduler_resource",
                "",
                &items,
                &[
                    "id",
                    "ceiling",
                    "task_access",
                    "isr_access",
                    "linked",
                    "link",
                ],
            ));
            "&scheduler_resource"
        }
        resources => {
            let rows = resources
                .iter()
                .map(|resource| Item::Row(resource_items(resource)))
                .collect::<Vec<_>>();
            objects.push(c_layout::labeled_initializer(
                "OS_MEMMAP static const Os_ResourceConfigType ecu_resources[]",
                "",
                &rows,
                &[
                    "id",
                    "ceiling",
                    "task_access",
                    "isr_access",
                    "linked",
                    "link",
                ],
            ));
            "ecu_resources"
        }
    };
    let internal_resources = if os.internal_resources.is_empty() {
        "NULL"
    } else {
        let rows = os
            .internal_resources
            .iter()
            .map(|resource| {
                Item::Row(vec![
                    format!(
                        "OS_INTERNAL_RESOURCE_ID_{}",
                        super::short_name(&resource.path)
                    ),
                    format!("{}u", resource.ceiling),
                ])
            })
            .collect::<Vec<_>>();
        objects.push(c_layout::labeled_initializer(
            "OS_MEMMAP static const Os_InternalResourceConfigType ecu_internal_resources[]",
            "",
            &rows,
            &["id", "ceiling"],
        ));
        "ecu_internal_resources"
    };
    let mut declarations = timing
        .alarms
        .iter()
        .filter_map(|alarm| callback_symbol(&alarm.action))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|callback| {
            c_layout::signature("OS_SEC_CODE void", callback, &["void".into()], ";", false)
        })
        .collect::<Vec<_>>();
    let mut category1 = 0u32;
    let mut priority_entries = vec![("[OS_INPUT_INTERRUPT]".to_owned(), "1u".to_owned())];
    let mut entries = Vec::new();
    for isr in &os.isrs {
        let symbol = isr.symbol();
        let handle = isr.handle();
        declarations.push(c_layout::signature(
            "OS_SEC_CODE void",
            &format!("OS_ISR_ENTRY({symbol})"),
            &["void".into()],
            ";",
            false,
        ));
        priority_entries.push((format!("[{handle}]"), format!("{}u", isr.priority)));
        entries.push(Item::Value(format!("[{handle}] = &OS_ISR_ENTRY({symbol})")));
        if isr.category1 {
            category1 |= 1u32 << isr.vector;
        }
    }
    let max_prio_key = priority_entries
        .iter()
        .map(|(k, _)| k.len())
        .max()
        .unwrap_or(0);
    let priorities: String = priority_entries
        .iter()
        .map(|(k, v)| {
            format!(
                "            {k}{}= {v},\n",
                " ".repeat(max_prio_key - k.len() + 1)
            )
        })
        .collect();
    let isr_config = if entries.is_empty() {
        "OS_MEMMAP static const Os_IsrConfigType ecu_interrupts = {\n    .priorities = {[OS_INPUT_INTERRUPT] = 1u},\n    .entries = NULL,\n};".into()
    } else {
        let entries = c_layout::initializer(
            "OS_MEMMAP static const Os_IsrEntryType ecu_isr_entries[OS_MAX_INTERRUPTS]",
            "",
            &entries,
        );
        format!(
            "{entries}\nOS_MEMMAP static const Os_IsrConfigType ecu_interrupts = {{\n    .priorities =\n        {{\n{priorities}        }},\n    .entries = ecu_isr_entries,\n}};"
        )
    };
    let mut names = Vec::new();
    let mut rows = Vec::new();
    for task in &os.tasks {
        let symbol = task.symbol();
        let name = if task.id == 0 {
            "task_name".into()
        } else {
            format!("task_name_{}", task.id)
        };
        declarations.push(format!("OS_SEC_CODE void OS_TASK_ENTRY({symbol})(void);"));
        names.push(format!(
            "OS_MEMMAP static const uint8 {name}[] = {};",
            serde_json::Value::from(super::short_name(&task.path))
        ));
        let mode = match (task.modes, os.modes.get(1)) {
            (2 | 3, Some(mode)) => {
                let custom = format!("OS_APP_MODE_{}", super::short_name(&mode.path));
                if task.modes == 2 {
                    custom
                } else {
                    format!("1u | {custom}")
                }
            }
            (mask, _) => format!("{mask}u"),
        };
        let kind = if task.events.is_empty() {
            "OS_BASIC_TASK"
        } else {
            "OS_EXTENDED_TASK"
        };
        let schedule = if task.nonpreemptive {
            "OS_SCHEDULE_NON"
        } else {
            "OS_SCHEDULE_FULL"
        };
        rows.push(format!("    {{\n        .id = {symbol},\n        .name = {name},\n        .entry = &OS_TASK_ENTRY({symbol}),\n        .priority = {}u,\n        .autostart_modes = {mode},\n        .kind = {kind},\n        .activation_limit = {}u,\n        .schedule = {schedule},\n        .internal_resource = {}u,\n    }},", task.priority, task.activation, task.internal_resource));
    }
    let gpt_counters: Vec<_> = timing
        .counters
        .iter()
        .filter_map(|counter| {
            counter
                .gpt_driver
                .as_ref()
                .map(|driver| (counter.symbol(), driver))
        })
        .collect();
    if !gpt_counters.is_empty() {
        declarations.push("OS_MEMMAP static void Ecu_GptHardwareTick(void);".into());
    }
    let template = outputs.template(super::outputs::OS, ECU_CONFIG)?;
    let counter_rows = timing
        .counters
        .iter()
        .map(|counter| {
            format!(
                "    {{\n        .id = {},\n        .maximum = {}u,\n        .ticks_per_base = {}u,\n        .minimum_cycle = {}u,\n        .software = {}u,\n        .external_driver = {}u,\n    }},",
                counter.symbol(),
                counter.maximum,
                counter.ticks_per_base,
                counter.minimum_cycle,
                u8::from(!counter.hardware),
                u8::from(counter.gpt_driver.is_some()),
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let (gpt_includes, gpt_version_checks, hardware_tick, gpt_os_functions, gpt_callbacks) =
        if gpt_counters.is_empty() {
            (
                String::new(),
                String::new(),
                "NULL".to_owned(),
                String::new(),
                String::new(),
            )
        } else {
            let mut callbacks =
                String::from("\n#define GPT_START_SEC_CODE\n#include \"Gpt_MemMap.h\"\n");
            for (counter_sym, driver) in &gpt_counters {
                callbacks.push_str(&format!(
                    "GPT_SEC_CODE void {}(void)\n{{\n    if (Os_TargetAdvanceHardwareCounter({counter_sym}) != E_OK)\n    {{\n        ShutdownOS(E_OS_STATE);\n    }}\n}}\n",
                    driver.notification_symbol
                ));
            }
            callbacks.push_str("#define GPT_STOP_SEC_CODE\n#include \"Gpt_MemMap.h\"");
            let version_checks = format!(
                "{}{}{}",
                c_layout::banner("Version Checks"),
                c_layout::release_check("Ecu_Config.c", "Gpt_Cfg.h", "GPT"),
                c_layout::release_check("Ecu_Config.c", "Gpt_MemMap.h", "MEMMAP"),
            );
            (
                "\n#include \"Gpt_Cfg.h\"\n#include \"Gpt_Host.h\"".to_owned(),
                version_checks,
                "&Ecu_GptHardwareTick".to_owned(),
                "\nOS_MEMMAP static void Ecu_GptHardwareTick(void)\n{\n    Gpt_HostAdvanceNanoseconds(UINT64_C(1000000));\n}".to_owned(),
                callbacks,
            )
        };
    let values = [
        ("GPT_INCLUDES", gpt_includes),
        ("GPT_VERSION_CHECKS", gpt_version_checks),
        ("HARDWARE_TICK", hardware_tick),
        ("GPT_OS_FUNCTIONS", gpt_os_functions),
        ("GPT_CALLBACKS", gpt_callbacks),
        ("TASK_SYMBOL", task_symbol.to_owned()),
        (
            "TASK",
            c_layout::short_function(&format!("TASK({task_symbol})"), "Ecu_TargetTask();"),
        ),
        ("TASK_DECLARATIONS", declarations.join("\n")),
        ("TASK_NAMES", names.join("\n")),
        ("TASK_ROWS", rows.join("\n")),
        ("TASK_COUNT", os.tasks.len().to_string()),
        ("RESOURCE_PTR", resources.into()),
        ("RESOURCE_COUNT", os.resources.len().to_string()),
        ("INTERNAL_RESOURCE_PTR", internal_resources.into()),
        (
            "INTERNAL_RESOURCE_COUNT",
            os.internal_resources.len().to_string(),
        ),
        (
            "USE_RES_SCHEDULER",
            u8::from(os.use_res_scheduler).to_string(),
        ),
        ("COUNTER_ROWS", counter_rows),
        ("COUNTER_COUNT", timing.counters.len().to_string()),
        ("COUNTER_SYMBOL", counter_symbol.to_owned()),
        ("OS_OBJECTS", objects.join("\n")),
        ("ISR_CONFIG", isr_config),
        (
            "CATEGORY1_MASK",
            if category1 == 0 {
                "0u".into()
            } else {
                format!("UINT32_C({category1})")
            },
        ),
        (
            "ALARM_PTR",
            if timing.alarms.is_empty() {
                "NULL"
            } else {
                "configured_alarms"
            }
            .to_owned(),
        ),
        ("ALARM_COUNT", timing.alarms.len().to_string()),
        (
            "SCHEDULE_PTR",
            if timing.tables.is_empty() {
                "NULL"
            } else {
                "schedule_tables"
            }
            .to_owned(),
        ),
        ("SCHEDULE_COUNT", timing.tables.len().to_string()),
    ];
    render_os_config(template, &values)
}

fn render_os_config(
    template: &str,
    values: &[(&str, String)],
) -> Result<String, Vec<PlanDiagnostic>> {
    use super::outputs::Edit;

    let anchors: Vec<_> = values.iter().map(|(key, _)| format!("@{key}@")).collect();
    let edits: Vec<_> = values
        .iter()
        .zip(&anchors)
        .map(|((key, value), anchor)| match *key {
            "TASK_SYMBOL" => Edit::Every(anchor, value),
            _ => Edit::Once(anchor, value),
        })
        .collect();
    super::outputs::render(template, ECU_CONFIG, &edits)
}

#[cfg(test)]
mod os_config_tests {
    use super::*;

    #[test]
    #[allow(
        clippy::disallowed_methods,
        reason = "inject missing and duplicate template anchors"
    )]
    fn os_config_checks_each_new_single_use_anchor() {
        let outputs = super::super::outputs::EcuOutputs::new(
            BuildTarget::LinuxX64ControlledV1,
            false,
            false,
            false,
        )
        .unwrap();
        let template = outputs
            .template(super::super::outputs::OS, ECU_CONFIG)
            .unwrap();
        let values = [
            ("TASK_DECLARATIONS", "OS_SEC_CODE void entry(void);"),
            (
                "TASK_NAMES",
                "OS_MEMMAP static const uint8 task_name[] = \"Test\";",
            ),
            ("TASK_ROWS", "    {.id = 0u, .entry = &entry},"),
            ("TASK_COUNT", "1"),
            ("COUNTER_ROWS", "    {.id = 0u},"),
            ("COUNTER_COUNT", "1"),
            ("COUNTER_SYMBOL", "OS_COUNTER_ID_Counter"),
            ("INTERNAL_RESOURCE_PTR", "ecu_internal_resources"),
            ("INTERNAL_RESOURCE_COUNT", "2"),
            (
                "ISR_CONFIG",
                "OS_MEMMAP static const Os_IsrConfigType ecu_interrupts = {0};",
            ),
            ("CATEGORY1_MASK", "UINT32_C(32)"),
            ("HARDWARE_TICK", "NULL"),
        ]
        .map(|(name, value)| (name, value.to_owned()));
        let rendered = render_os_config(template, &values).unwrap();
        for (key, value) in &values {
            let anchor = format!("@{key}@");
            assert!(!rendered.contains(&anchor));
            assert_eq!(
                rendered
                    .matches(
                        &template
                            .lines()
                            .find(|line| line.contains(&anchor))
                            .unwrap()
                            .replace(&anchor, value)
                    )
                    .count(),
                1,
                "{anchor}"
            );
            for malformed in [template.replace(&anchor, ""), format!("{template}{anchor}")] {
                let diagnostics = render_os_config(&malformed, &values).unwrap_err();
                assert_eq!(diagnostics.len(), 1);
                assert_eq!(diagnostics[0].code, "TEMPLATE_ANCHOR");
                assert_eq!(diagnostics[0].object.as_deref(), Some(ECU_CONFIG));
                assert!(diagnostics[0].message.to_string().contains(&anchor));
            }
        }
    }
}

#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "tests derive variant inputs from fixture ARXML"
)]
mod ownership_tests {
    use super::application_slots_from_sources;
    use crate::integration::InputSource;

    fn sources() -> Vec<InputSource> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/component-pipeline/arxml");
        let mut sources = std::fs::read_dir(root)
            .unwrap()
            .map(|entry| {
                let entry = entry.unwrap();
                InputSource::new(
                    entry.file_name().to_str().unwrap(),
                    std::fs::read(entry.path()).unwrap(),
                )
                .unwrap()
            })
            .collect::<Vec<_>>();
        sources.sort_by(|left, right| left.logical_path().cmp(right.logical_path()));
        sources
    }

    #[test]
    fn sealed_structural_ownership_uses_real_application_producers_and_typed_bindings() {
        let source = sources();
        let slots =
            application_slots_from_sources(&source).unwrap_or_else(|issues| panic!("{issues:?}"));
        assert_eq!(slots.len(), 3);
        assert_eq!(
            slots
                .iter()
                .map(|slot| slot.source_paths[0].as_str())
                .collect::<std::collections::BTreeSet<_>>(),
            std::collections::BTreeSet::from([
                "application/Ingress.c",
                "application/Observe.c",
                "application/Process.c"
            ])
        );
        assert!(
            !slots
                .iter()
                .any(|slot| slot.component_path.ends_with("DcmService"))
        );
        for (file, before, after) in [
            (
                "composition.arxml",
                "TYPE-TREF DEST=\"APPLICATION-SW-COMPONENT-TYPE\"",
                "TYPE-TREF DEST=\"SERVICE-SW-COMPONENT-TYPE\"",
            ),
            (
                "ecuc.arxml",
                "<VALUE-REF DEST=\"SW-COMPONENT-PROTOTYPE\">/Application/Pipeline/IngressInstance",
                "<VALUE-REF DEST=\"APPLICATION-SW-COMPONENT-TYPE\">/Application/Pipeline/IngressInstance",
            ),
        ] {
            let mut changed = source.clone();
            let input = changed
                .iter_mut()
                .find(|input| input.logical_path() == file)
                .unwrap();
            let text = std::str::from_utf8(input.bytes()).unwrap();
            assert!(text.contains(before));
            *input = InputSource::new(file, text.replacen(before, after, 1).into_bytes()).unwrap();
            assert!(
                application_slots_from_sources(&changed)
                    .unwrap_err()
                    .iter()
                    .any(|issue| issue.code == "REFERENCE_DEST")
            );
        }
        // Ownership does not authorize a catalog: unrelated ECUC definition
        // identities remain native validation's responsibility, outside this proof.
        let mut unrelated = source;
        let input = unrelated
            .iter_mut()
            .find(|input| input.logical_path() == "ecuc.arxml")
            .unwrap();
        let text = std::str::from_utf8(input.bytes()).unwrap();
        assert!(text.contains("/AUTOSAR/EcucDefs/Can/CanGeneral/CanDevErrorDetect"));
        *input = InputSource::new(
            "ecuc.arxml",
            text.replacen(
                "/AUTOSAR/EcucDefs/Can/CanGeneral/CanDevErrorDetect",
                "/Vendor/Extension/CanDevErrorDetect",
                1,
            )
            .into_bytes(),
        )
        .unwrap();
        assert_eq!(application_slots_from_sources(&unrelated).unwrap(), slots);
    }

    #[test]
    fn newly_generated_did_callback_template_has_clean_placeholder_annotation() {
        use crate::Workspace;
        use crate::arxml::diagnostics::{DiagnosticChange, DidRequest};
        use std::sync::atomic::{AtomicU64, Ordering};

        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "autra-did-placeholder-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let mut workspace = Workspace::create(&dir, "DidPlaceholderEcu").unwrap();
        workspace
            .apply_diagnostic_change(
                &DiagnosticChange::Did(DidRequest {
                    id: "0xF195".into(),
                    name: "CustomBuildId".into(),
                    length: Some(4),
                    writable: Some(false),
                    read_sessions: None,
                    write_sessions: None,
                    write_security: None,
                    data_ref: None,
                    byte_offset: None,
                    use_port: None,
                    read_callback: Some("ReadCustomBuildId".into()),
                    write_callback: None,
                    nvm_block: None,
                }),
                None,
            )
            .unwrap();
        workspace
            .apply_diagnostic_change(
                &DiagnosticChange::Did(DidRequest {
                    id: "0xF196".into(),
                    name: "LongSerialNumber".into(),
                    length: Some(10),
                    writable: Some(false),
                    read_sessions: None,
                    write_sessions: None,
                    write_security: None,
                    data_ref: None,
                    byte_offset: None,
                    use_port: None,
                    read_callback: Some("ReadLongSerialNumber".into()),
                    write_callback: None,
                    nvm_block: None,
                }),
                None,
            )
            .unwrap();
        workspace.save().unwrap();

        let plan = workspace.saved_integration_plan().unwrap();
        let seeds = plan.application_seed_files().unwrap();
        assert_eq!(seeds.len(), 1);
        let source = std::str::from_utf8(&seeds[0].1).unwrap();
        assert!(source.is_ascii(), "generated C template must be pure ASCII");

        let short_pos = source.find("ReadCustomBuildId").unwrap();
        let short_open = source[short_pos..].find('{').unwrap() + short_pos;
        let short_close = source[short_open..].find('}').unwrap() + short_open;
        let short_body = &source[short_open..=short_close];
        assert!(
            short_body.contains(
                "/* Example zero-fill placeholder: replace with actual DID response bytes and return E_OK. */"
            ),
            "missing placeholder annotation in 4-byte DID callback:\n{short_body}"
        );
        assert!(short_body.contains("Data[0] = 0u;"));
        assert!(short_body.contains("Data[3] = 0u;"));
        assert!(short_body.contains("return E_OK;"));

        let long_pos = source.find("ReadLongSerialNumber").unwrap();
        let long_open = source[long_pos..].find('{').unwrap() + long_pos;
        let long_end = source[long_open..].find("return E_OK;").unwrap() + long_open;
        let long_body = &source[long_open..=long_end];
        assert!(
            long_body.contains(
                "/* Example zero-fill placeholder: replace with actual DID response bytes and return E_OK. */"
            ),
            "missing placeholder annotation in 10-byte DID callback:\n{long_body}"
        );
        assert!(long_body.contains("for (uint32 index = 0u; index < 10u; ++index)"));
        assert!(long_body.contains("Data[index] = 0u;"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
