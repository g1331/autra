//! Emit the validated diagnostic configuration and memory dimensions.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout};
use crate::integration::inspect::dem::DemContract;

pub(super) fn emit(
    config: &DemContract,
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
    let header = format!(
        r#"{includes}#include "Dem.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define DEM_EVENT_COUNT {events}u /**< Number of configured monitors. */
#define DEM_CYCLE_COUNT {cycles}u /**< Number of configured operation cycles. */
#define DEM_CONDITION_COUNT {condition_count}u /**< Number of configured enable conditions. */
#define DEM_CONDITION_CAPACITY {condition_capacity}u /**< Allocated condition slots. */
#define DEM_CONDITION_REF_CAPACITY {reference_capacity}u /**< Allocated event-to-condition references. */
#define DEM_IMAGE_SIZE {image_size}u /**< Two persistent bytes per event. */
#define DEM_NVM_BLOCK_ID {block_id}u /**< Permanent NvM block reserved for Dem. */
#define DEM_CLIENT_ID {client_id}u /**< Configured Dcm client handle. */
#define DEM_STATUS_MASK {status_mask}u /**< Supported primary memory UDS status bits. */
{types}/** Select the NvM write trigger for a diagnostic event. */
typedef enum {{
    DEM_DURING_SHUTDOWN, /**< Save the event on graceful ECU shutdown. */
    DEM_IMMEDIATE_AT_FIRST_OCCURRENCE /**< Queue a write at the first confirmed failure. */
}} Dem_StoragePolicyType;

/** Generated monitor settings with resolved cycle and enable-condition indices. */
typedef struct {{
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
    Dem_StoragePolicyType policy; /**< When confirmed history becomes persistent. */
}} Dem_EventConfigType;

/** Initial enable condition state and configured ID. */
typedef struct {{
    uint8 id; /**< Configured condition handle. */
    boolean initial; /**< TRUE the condition is fulfilled at startup. */
}} Dem_ConditionConfigType;
{data}#define DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventConfigType Dem_Events[DEM_EVENT_COUNT];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint8 Dem_Cycles[DEM_CYCLE_COUNT];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint16 Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY];
#define DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_VAR_CLEARED uint8 Dem_NvRam[DEM_IMAGE_SIZE];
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
DEM_CODE Std_ReturnType Dem_CommitNvStore(void);
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Dem_Cfg.h", "Dem.h", "DEM")
            + &c_layout::release_check("Dem_Cfg.h", "Dem_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        types = c_layout::banner("Public Types"),
        data = c_layout::banner("Public Data"),
        functions = c_layout::banner("Public Functions & Callbacks"),
        image_size = events * 2,
        block_id = config.block_id,
        client_id = config.client_id,
        status_mask = config.status_mask,
    );
    outputs.emit(
        ECU,
        "include/Dem_Cfg.h",
        c_layout::header("DEM_CFG_H", &header),
    )?;
    outputs.emit(ECU, "src/Dem_PBcfg.c", source(config))
}

fn source(config: &DemContract) -> String {
    let mut events = String::new();
    let mut refs = Vec::new();
    for event in &config.events {
        let policy = if event.immediate {
            "DEM_IMMEDIATE_AT_FIRST_OCCURRENCE"
        } else {
            "DEM_DURING_SHUTDOWN"
        };
        let debounce = &event.debounce;
        events.push_str(&format!(
            "    {{ {}u, {}u, {}u, {}u, {}u, {}, {}, {}u, {}u, {}u, {policy} }},\n",
            event.dtc,
            refs.len(),
            event.id,
            event.cycle,
            event.conditions.len(),
            debounce.passed,
            debounce.failed,
            debounce.increment,
            debounce.decrement,
            event.confirmation
        ));
        refs.extend(event.conditions.iter().copied());
    }
    if refs.is_empty() {
        refs.push(0);
    }
    let refs = refs
        .iter()
        .map(|index| format!("{index}u"))
        .collect::<Vec<_>>()
        .join(", ");
    let cycles = config
        .cycles
        .iter()
        .map(|id| format!("{id}u"))
        .collect::<Vec<_>>()
        .join(", ");
    let mut conditions = config
        .conditions
        .iter()
        .map(|condition| {
            let value = if condition.initial { "TRUE" } else { "FALSE" };
            format!("    {{ {}u, {value} }},\n", condition.id)
        })
        .collect::<String>();
    if conditions.is_empty() {
        conditions.push_str("    {0u, FALSE},\n");
    }
    format!(
        r#"/** @file Dem event tables and the diagnostic image committed by the ECU owner. */
{includes}#include "Dem_Cfg.h"
#include "Fls_HostStoreControl.h"
{public_data}#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
DEM_VAR_CLEARED uint8 Dem_NvRam[DEM_IMAGE_SIZE];
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventConfigType Dem_Events[DEM_EVENT_COUNT] = {{
{events}}};
DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint8 Dem_Cycles[DEM_CYCLE_COUNT] = {{ {cycles} }};
DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY] = {{
{conditions}}};
DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint16 Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY] = {{ {refs} }};
#define DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
{public_functions}#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
DEM_CODE Std_ReturnType Dem_CommitNvStore(void) {{ return Fls_HostStoreCommit(); }}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        public_data = c_layout::banner("Public Data"),
        public_functions = c_layout::banner("Public Functions & Callbacks"),
    )
}
