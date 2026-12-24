//! Static function inhibition tables indexed independently of sparse API handles.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::dem::{DemContract, fim::FiMContract};

pub(super) fn emit(
    config: &FiMContract,
    dem: &DemContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let switch = |on| if on { "STD_ON" } else { "STD_OFF" };
    let handles = config
        .functions
        .iter()
        .map(|(name, id)| (symbolic_names::name("FiM", "FiMFID", name), id))
        .collect::<Vec<_>>();
    let defines = handles
        .iter()
        .map(|(symbol, id)| format!("#define {symbol} {id}u\n"))
        .collect::<String>();
    let header = format!(
        r#"{includes}#include "FiM_Types.h"
#include "Dem_Types.h"
#include "MemMap_Version.h"

{versions}{checks}{macros}/** ECUC_FiM_00610, ECUC_FiM_00094, ECUC_FiM_00087: API and diagnostic switches.
 * SWS_Fim_00013: table sizes after expanding and deduplicating inhibition relations. */
#define FIM_DEV_ERROR_DETECT {dev_error_detect}
#define FIM_AVAILABILITY_SUPPORT {availability}
#define FIM_VERSION_INFO_API {version}
#define FIM_EVENT_COUNT {events}u
#define FIM_FID_COUNT {functions}u
#define FIM_LINK_COUNT {links}u

/** SWS_BSW_00200: symbolic handles for the selected FiMFID containers. */
{defines}
{types}/** Monitor inhibition predicates. */
typedef enum
{{
    FIM_LAST_FAILED, /**< TF set. */
    FIM_NOT_TESTED, /**< TNCTOC set. */
    FIM_TESTED, /**< TNCTOC clear. */
    FIM_TESTED_AND_FAILED /**< TF set and TNCTOC clear. */
}} FiM_MaskType;

/** One expanded event-to-function inhibition relation. */
typedef struct
{{
    uint32 event; /**< Index in FiM_Events. */
    uint32 function; /**< Index in FiM_Functions. */
    FiM_MaskType mask; /**< Monitor predicate. */
}} FiM_LinkType;

{data}#define FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const boolean FiM_Triggered;
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventIdType FiM_Events[FIM_EVENT_COUNT];
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_FunctionIdType FiM_Functions[FIM_FID_COUNT];
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_LinkType FiM_Links[FIM_LINK_COUNT];
#define FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("FiM_Cfg.h", "FiM_Types.h", "FIM")
            + &c_layout::release_check("FiM_Cfg.h", "Dem_Types.h", "DEM")
            + &c_layout::release_check("FiM_Cfg.h", "FiM_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        types = c_layout::banner("Public Types"),
        data = c_layout::banner("Public Data"),
        dev_error_detect = switch(config.dev_error_detect),
        availability = switch(config.availability),
        version = switch(config.version),
        events = dem.events.len(),
        functions = config.functions.len(),
        links = config.links.len()
    );
    outputs.emit(
        ECU,
        "include/FiM_Cfg.h",
        c_layout::header("FIM_CFG_H", &header),
    )?;
    let event_items: Vec<c_layout::Item> = dem
        .events
        .iter()
        .map(|e| c_layout::Item::Value(format!("{}u", e.id)))
        .collect();
    let func_items: Vec<c_layout::Item> = handles
        .iter()
        .map(|(symbol, _)| c_layout::Item::Value(symbol.clone()))
        .collect();
    let link_rows: Vec<c_layout::Item> = config
        .links
        .iter()
        .map(|(event, function, mask)| {
            c_layout::Item::Row(vec![
                format!("{event}u"),
                format!("{function}u"),
                mask.clone(),
            ])
        })
        .collect();
    let events_def = c_layout::initializer(
        "FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventIdType FiM_Events[FIM_EVENT_COUNT]",
        "",
        &event_items,
    );
    let funcs_def = c_layout::initializer(
        "FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_FunctionIdType FiM_Functions[FIM_FID_COUNT]",
        "",
        &func_items,
    );
    let links_def = c_layout::initializer(
        "FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_LinkType FiM_Links[FIM_LINK_COUNT]",
        "",
        &link_rows,
    );
    let source = format!(
        r#"{includes}#include "FiM_Cfg.h"

{data}#define FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const boolean FiM_Triggered = {triggered};
{events_def}
{funcs_def}
{links_def}
#define FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
"#,
        triggered = if config.triggered { "TRUE" } else { "FALSE" },
        includes = c_layout::banner("Includes"),
        data = c_layout::banner("Public Data")
    );
    outputs.emit(ECU, "src/FiM_PBcfg.c", source)
}
