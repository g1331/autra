//! Emit the validated diagnostic configuration and memory dimensions.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout};
use crate::integration::inspect::dem::DemContract;

pub(super) fn emit(
    config: &DemContract,
    composition: &crate::integration::composition::CompositionContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let events = config.events.len();
    let cycles = config.cycles.len();
    let condition_count = config.conditions.len();
    let condition_capacity = condition_count.max(1);
    let reference_capacity = config
        .events
        .iter()
        .map(|event| event.conditions.len())
        .sum::<usize>()
        .max(1);
    let image_size = config
        .events
        .iter()
        .map(|event| event.image_size())
        .sum::<usize>();
    let record_capacity = config
        .events
        .iter()
        .map(|e| e.records.len())
        .sum::<usize>()
        .max(1);
    let extra = image_size - events * crate::DEM_ENTRY_BYTES;
    let mut macros = c_layout::banner("Public Macros");
    let det = if config.dev_error_detect {
        "STD_ON"
    } else {
        "STD_OFF"
    };
    macros.push_str(&format!(
        "#define DEM_DEV_ERROR_DETECT {det} /**< ECUC_Dem_00648: DemDevErrorDetect. */\n"
    ));
    if let Some(fim) = &config.fim {
        macros.push_str(
            "#define DEM_TRIGGER_FIM_REPORTS STD_ON /**< ECUC_Dem_00719: Notify FiM. */\n",
        );
        super::fim::emit(fim, config, outputs)?;
    } else {
        macros.push_str(
            "#define DEM_TRIGGER_FIM_REPORTS STD_OFF /**< ECUC_Dem_00719: No FiM configured. */\n",
        );
    }
    let mut types = c_layout::banner("Public Types");
    let mut declarations = String::new();
    let mut tables = String::new();
    let mut includes = String::new();
    let max = config
        .events
        .iter()
        .map(|e| e.frame_size())
        .max()
        .unwrap_or(0);
    macros.push_str(&format!("#define DEM_HISTORY_SIZE {extra}u /**< Additional bytes after the status pairs. */\n#define DEM_FRAME_SIZE {max}u /**< Largest single snapshot in bytes. */\n"));
    if extra != 0 {
        if max != 0 {
            // Only the service client declaring these synchronous readers belongs here.
            let readers = config
                .events
                .iter()
                .flat_map(|event| &event.dids)
                .map(|did| did.symbol.as_str())
                .collect::<std::collections::BTreeSet<_>>();
            for component in composition.components.iter().filter(|component| {
                component
                    .runnables
                    .iter()
                    .any(|r| readers.contains(r.symbol.as_str()))
            }) {
                includes.push_str(&format!(
                    "#include \"{}\"\n",
                    component.header.trim_start_matches("include/")
                ));
            }
        }
        types.push_str(HISTORY_TYPES);
        declarations.push_str(
            "extern DEM_SEC_CONFIG_DATA const Dem_HistoryConfigType Dem_History[DEM_EVENT_COUNT];\n",
        );
        tables = history(config);
    }
    let mut callbacks = String::new();
    let configuration = source(config, &tables, &includes, &mut callbacks);
    let header = format!(
        r#"{includes}#include "Dem.h"
#include "NvM_Cfg.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define DEM_EVENT_COUNT {events}u /**< Number of configured monitors. */
#define DEM_RECORD_CAPACITY {record_capacity}u /**< Configured record slots, at least one. */
#define DEM_CYCLE_COUNT {cycles}u /**< Number of configured operation cycles. */
#define DEM_CONDITION_COUNT {condition_count}u /**< Number of configured enable conditions. */
#define DEM_CONDITION_CAPACITY {condition_capacity}u /**< Allocated condition slots. */
#define DEM_CONDITION_REF_CAPACITY {reference_capacity}u /**< Allocated event-to-condition references. */
#define DEM_IMAGE_SIZE {image_size}u /**< Persistent status pairs and configured event data. */
#define DEM_NVM_BLOCK_ID NVM_DEM_BLOCK_ID /**< Permanent NvM block reserved for Dem. */
#define DEM_CLIENT_ID {client_id}u /**< Configured Dcm client handle. */
#define DEM_STATUS_MASK {status_mask}u /**< Supported primary memory UDS status bits. */
{types}/** Select the NvM write trigger for a diagnostic event. */
typedef enum
{{
    DEM_DURING_SHUTDOWN, /**< Save the event on graceful ECU shutdown. */
    DEM_IMMEDIATE_AT_FIRST_OCCURRENCE /**< Queue a write at the first confirmed failure. */
}} Dem_StoragePolicyType;

/** Generated monitor settings with resolved cycle and enable-condition indices. */
typedef struct
{{
    uint32 dtc; /**< UDS identifier, zero if no DTC is exposed. */
    uint32 condition_offset; /**< Index of the first condition reference. */
    Dem_EventIdType id; /**< Configured monitor handle. */
    uint16 cycle; /**< Index into Dem_Cycles. */
    uint16 condition_count; /**< All of these conditions must be fulfilled. */
    sint16 passed_threshold; /**< Negative counter threshold for PASSED. */
    sint16 failed_threshold; /**< Positive counter threshold for FAILED. */
    uint16 increment; /**< PREFAILED step, or zero for monitor-internal qualification. */
    uint16 decrement; /**< PREPASSED step, or zero for monitor-internal qualification. */
    uint8 confirmation; /**< Failed operation cycles needed for confirmation. */
    /** Optional restart notification. */
    Std_ReturnType (*init_monitor)(Dem_InitMonitorReasonType reason);
    /** Optional UDS notification. */
    Std_ReturnType (*uds_changed)(Dem_UdsStatusByteType previous, Dem_UdsStatusByteType current);
    Std_ReturnType (*monitor_changed)(void); /**< Optional synchronous monitor notification. */
    Dem_StoragePolicyType policy; /**< When confirmed history becomes persistent. */
}} Dem_EventConfigType;

/** Initial enable condition state and configured ID. */
typedef struct
{{
    uint8 id; /**< Configured condition handle. */
    boolean initial; /**< TRUE the condition is fulfilled at startup. */
}} Dem_ConditionConfigType;
{data}#define DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_SEC_CONFIG_DATA const Dem_EventConfigType Dem_Events[DEM_EVENT_COUNT];
extern DEM_SEC_CONFIG_DATA const uint8 Dem_Cycles[DEM_CYCLE_COUNT];
extern DEM_SEC_CONFIG_DATA const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY];
extern DEM_SEC_CONFIG_DATA const uint16 Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY];
{declarations}#define DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_SEC_VAR_CLEARED uint8 Dem_NvRam[DEM_IMAGE_SIZE];
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
{functions}#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
/**
 * Publish the completed NvM write using the selected ECU integration.
 * @return E_OK once the configured backend accepts the committed image.
 * Preconditions: NvM completed the write. No exclusive area held.
 * Context: Scheduled ECU task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_CommitNvStore(void);
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Dem_Cfg.h", "Dem.h", "DEM")
            + &c_layout::release_check("Dem_Cfg.h", "NvM_Cfg.h", "NVM")
            + &c_layout::release_check("Dem_Cfg.h", "Dem_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        functions = c_layout::banner("Public Functions & Callbacks"),
        client_id = config.client_id,
        status_mask = config.status_mask,
    );
    let mut callback_header = format!(
        "{}#include \"Rte_Dem_Type.h\"\n{}{}",
        c_layout::banner("Includes"),
        c_layout::banner("Version Checks"),
        c_layout::release_check("Rte_DemCallbacks.h", "Rte_Dem_Type.h", "RTE"),
    );
    c_layout::append_banner(
        &mut callback_header,
        "Public Functions & Callbacks",
        &callbacks,
    );
    outputs.emit(
        ECU,
        "include/Rte_DemCallbacks.h",
        c_layout::header("RTE_DEMCALLBACKS_H", &callback_header),
    )?;
    outputs.emit(
        ECU,
        "include/Dem_Cfg.h",
        c_layout::header("DEM_CFG_H", &header),
    )?;
    outputs.emit(ECU, "src/Dem_PBcfg.c", configuration)
}

fn source(config: &DemContract, tables: &str, readers: &str, callbacks: &mut String) -> String {
    let mut event_rows = Vec::new();
    let mut refs = Vec::new();
    for event in &config.events {
        let policy = if event.immediate {
            "DEM_IMMEDIATE_AT_FIRST_OCCURRENCE"
        } else {
            "DEM_DURING_SHUTDOWN"
        };
        let debounce = &event.debounce;
        let mut fields = vec![
            format!("{}u", event.dtc),
            format!("{}u", refs.len()),
            format!("{}u", event.id),
            format!("{}u", event.cycle),
            format!("{}u", event.conditions.len()),
            debounce.passed.to_string(),
            debounce.failed.to_string(),
            format!("{}u", debounce.increment),
            format!("{}u", debounce.decrement),
            format!("{}u", event.confirmation),
        ];
        for (callback, (params, arguments)) in event.callbacks.iter().zip([
            (
                "Dem_InitMonitorReasonType reason",
                " * @param[in] reason Initialization trigger.\n",
            ),
            (
                "Dem_UdsStatusByteType previous, Dem_UdsStatusByteType current",
                " * @param[in] previous Old UDS status.\n * @param[in] current New UDS status.\n",
            ),
            ("void", ""),
        ]) {
            if let Some(name) = callback {
                callbacks.push_str(&format!(
                    "/** Application notification for event {}.\n{arguments} * @return Application result, ignored by Dem.\n * Preconditions: Configured event notification.\n * Context: Reporting or scheduled task outside DEM_STATE.\n * Reentrancy: Serialized for this event by the integration.\n * Ownership: No caller storage is retained.\n */\nextern Std_ReturnType {name}({params});\n",
                    event.id
                ));
                fields.push(name.clone());
            } else {
                fields.push("NULL_PTR".into());
            }
        }
        fields.push(policy.into());
        event_rows.push(c_layout::Item::Row(fields));
        refs.extend(event.conditions.iter().copied());
    }
    if refs.is_empty() {
        refs.push(0);
    }
    let ref_items: Vec<c_layout::Item> = refs
        .iter()
        .map(|index| c_layout::Item::Value(format!("{index}u")))
        .collect();
    let cycle_items: Vec<c_layout::Item> = config
        .cycles
        .iter()
        .map(|id| c_layout::Item::Value(format!("{id}u")))
        .collect();
    let mut cond_rows: Vec<c_layout::Item> = config
        .conditions
        .iter()
        .map(|condition| {
            let value = if condition.initial { "TRUE" } else { "FALSE" };
            c_layout::Item::Row(vec![format!("{}u", condition.id), value.into()])
        })
        .collect();
    if cond_rows.is_empty() {
        cond_rows.push(c_layout::Item::Row(vec!["0u".into(), "FALSE".into()]));
    }
    let events_def = c_layout::labeled_initializer(
        "DEM_SEC_CONFIG_DATA const Dem_EventConfigType Dem_Events[DEM_EVENT_COUNT]",
        "",
        &event_rows,
        &[
            "dtc",
            "condition_offset",
            "id",
            "cycle",
            "condition_count",
            "passed_threshold",
            "failed_threshold",
            "increment",
            "decrement",
            "confirmation",
            "init_monitor",
            "uds_changed",
            "monitor_changed",
            "policy",
        ],
    );
    let cycles_def = c_layout::initializer(
        "DEM_SEC_CONFIG_DATA const uint8 Dem_Cycles[DEM_CYCLE_COUNT]",
        "",
        &cycle_items,
    );
    let conditions_def = c_layout::labeled_initializer(
        "DEM_SEC_CONFIG_DATA const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY]",
        "",
        &cond_rows,
        &["id", "initial"],
    );
    let refs_def = c_layout::initializer(
        "DEM_SEC_CONFIG_DATA const uint16 Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY]",
        "",
        &ref_items,
    );
    format!(
        r#"/** @file Dem event tables and the diagnostic image committed by the ECU owner. */
{core}{includes}{readers}#include "Rte_DemCallbacks.h"
#include "Dem_Cfg.h"
{public_data}#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
DEM_SEC_VAR_CLEARED uint8 Dem_NvRam[DEM_IMAGE_SIZE];
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
{tables}{events_def}
{cycles_def}
{conditions_def}
{refs_def}
#define DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        core = if readers.is_empty() {
            ""
        } else {
            "#define RTE_CORE\n"
        },
        public_data = c_layout::banner("Public Data"),
    )
}

const HISTORY_TYPES: &str = r#"/** A fixed-width diagnostic reader, called without holding DEM_STATE. */
typedef struct
{
    uint16 id; /**< UDS data identifier. */
    uint16 length; /**< Bytes written on success. */
    Std_ReturnType (*read)(uint8 *data); /**< Synchronous application reader. */
} Dem_DidType;

/** Offsets are relative to the end of the status pairs. */
typedef struct
{
    uint16 offset; /**< First record, followed by the optional aging counter. */
    uint16 size; /**< Bytes per snapshot, including record number. */
    uint8 threshold; /**< Zero disables aging. */
    uint8 count; /**< Number of configured record numbers. */
    uint8 did_count; /**< Number of DIDs in each record. */
    const uint8 *numbers; /**< Record numbers in configuration order. */
    const Dem_DidType *dids; /**< Data elements in wire order. */
    boolean tested; /**< Require a completed test in each aging cycle. */
    boolean clean; /**< Exclude cycles with a failed report. */
} Dem_HistoryConfigType;

"#;

fn history(config: &DemContract) -> String {
    let mut tables = String::new();
    let mut rows = Vec::new();
    let mut offset = 0;
    let flag = |v| if v { "TRUE" } else { "FALSE" };
    for event in &config.events {
        let id = event.id;
        let (num_ptr, did_ptr) = if event.dids.is_empty() {
            ("NULL_PTR".to_owned(), "NULL_PTR".to_owned())
        } else {
            let num_items: Vec<c_layout::Item> = event
                .records
                .iter()
                .map(|n| c_layout::Item::Value(format!("{n}u")))
                .collect();
            tables.push_str(&c_layout::initializer(
                &format!("static DEM_SEC_CONFIG_DATA const uint8 Dem_Numbers{id}[]"),
                "",
                &num_items,
            ));
            tables.push('\n');
            let did_rows: Vec<c_layout::Item> = event
                .dids
                .iter()
                .map(|did| {
                    c_layout::Item::Row(vec![
                        format!("{}u", did.id),
                        format!("{}u", did.length),
                        format!("&{}", did.symbol),
                    ])
                })
                .collect();
            tables.push_str(&c_layout::labeled_initializer(
                &format!("static DEM_SEC_CONFIG_DATA const Dem_DidType Dem_Dids{id}[]"),
                "",
                &did_rows,
                &["id", "length", "read"],
            ));
            tables.push('\n');
            (format!("Dem_Numbers{id}"), format!("Dem_Dids{id}"))
        };
        rows.push(c_layout::Item::Row(vec![
            format!("{offset}u"),
            format!("{}u", event.frame_size()),
            format!("{}u", event.aging_threshold.unwrap_or(0)),
            format!("{}u", event.records.len()),
            format!("{}u", event.dids.len()),
            num_ptr,
            did_ptr,
            flag(config.aging_requires_test).into(),
            flag(config.aging_requires_clean).into(),
        ]));
        offset += event.image_size() - crate::DEM_ENTRY_BYTES;
    }
    let history_def = c_layout::labeled_initializer(
        "DEM_SEC_CONFIG_DATA const Dem_HistoryConfigType Dem_History[DEM_EVENT_COUNT]",
        "",
        &rows,
        &[
            "offset",
            "size",
            "threshold",
            "count",
            "did_count",
            "numbers",
            "dids",
            "tested",
            "clean",
        ],
    );
    format!("{tables}{history_def}\n")
}
