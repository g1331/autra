//! Emit the validated Watchdog stack (Wdg, WdgIf, WdgM) configuration headers and PBcfg tables.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::watchdog::{
    WatchdogStackContract, WdgContract, WdgIfContract, WdgMContract,
};

pub(super) fn emit(
    stack: &WatchdogStackContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    if let Some(wdg) = &stack.wdg {
        emit_wdg(wdg, outputs)?;
    }
    if let Some(wdg_if) = &stack.wdg_if {
        emit_wdg_if(wdg_if, outputs)?;
    }
    if let Some(wdg_m) = &stack.wdg_m {
        emit_wdg_m(wdg_m, outputs)?;
    }
    Ok(())
}

fn emit_wdg(
    config: &WdgContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "WDG_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Wdg_00115: WdgDevErrorDetect.",
        ),
        (
            "WDG_DISABLE_ALLOWED",
            std_switch(config.disable_allowed),
            "ECUC_Wdg_00116: WdgDisableAllowed.",
        ),
        (
            "WDG_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Wdg_00119: WdgVersionInfoApi.",
        ),
        (
            "WDG_INDEX",
            &format!("{}u", config.index),
            "ECUC_Wdg_00117: WdgIndex.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let header_body = format!(
        r#"{includes}#include "Wdg.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable Wdg driver configuration. */
extern const WDG_SEC_CONFIG_DATA Wdg_ConfigType Wdg_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Wdg_Cfg.h", "Wdg.h", "WDG")
            + &c_layout::release_check("Wdg_Cfg.h", "Wdg_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("WDG", "Wdg", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("WDG", "Wdg", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/Wdg_Cfg.h",
        format!(
            "/** @file Generated Wdg MCAL pre-compile configuration. */\n{}",
            c_layout::header("WDG_CFG_H", &header_body)
        ),
    )?;

    let source = format!(
        r#"/** @file Selected Wdg MCAL configuration set. */
{includes}#include "Wdg_Cfg.h"
{versions}{checks}{public_data}{config_start}const WDG_SEC_CONFIG_DATA Wdg_ConfigType Wdg_Config = {{
    .default_mode = {default_mode},
    .initial_timeout_ms = {initial_ms}u,
    .max_timeout_ms = {max_ms}u,
    .disable_allowed = {disable_allowed},
    .dev_error_detect = {det},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Wdg_PBcfg.c", "Wdg_Cfg.h", "WDG")
            + &c_layout::release_check("Wdg_PBcfg.c", "Wdg_MemMap.h", "MEMMAP"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("WDG", "Wdg", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("WDG", "Wdg", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        default_mode = config.default_mode.c_literal(),
        initial_ms = config.initial_timeout_ms,
        max_ms = config.max_timeout_ms,
        disable_allowed = bool_lit(config.disable_allowed),
        det = bool_lit(config.dev_error_detect),
    );
    outputs.emit(ECU, "src/Wdg_PBcfg.c", source)
}

fn emit_wdg_if(
    config: &WdgIfContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "WDGIF_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_WdgIf_00005: WdgIfDevErrorDetect.",
        ),
        (
            "WDGIF_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_WdgIf_00006: WdgIfVersionInfoApi.",
        ),
        (
            "WDGIF_NUMBER_OF_DEVICES",
            &format!("{}u", config.devices.len()),
            "Number of configured WdgIf routing devices.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let handles: Vec<_> = config
        .devices
        .iter()
        .map(|dev| {
            (
                symbolic_names::name("WdgIf", "WdgIfDevice", &dev.path),
                format!("{}u", dev.device_index),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated WdgIf device symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "WdgIf.h"
{versions}{checks}{macros}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("WdgIf_Cfg.h", "WdgIf.h", "WDGIF"),
    );
    outputs.emit(
        ECU,
        "include/WdgIf_Cfg.h",
        format!(
            "/** @file Generated WdgIf pre-compile configuration and device handles. */\n{}",
            c_layout::header("WDGIF_CFG_H", &header_body)
        ),
    )?;

    let rows: Vec<c_layout::Item> = config
        .devices
        .iter()
        .map(|dev| {
            c_layout::Item::Row(vec![
                symbolic_names::name("WdgIf", "WdgIfDevice", &dev.path),
                "&Wdg_SetMode".into(),
                "&Wdg_SetTriggerCondition".into(),
            ])
        })
        .collect();
    let devices_table = c_layout::labeled_initializer(
        "static const WDGIF_SEC_CONFIG_DATA WdgIf_DeviceType wdgif_devices[WDGIF_NUMBER_OF_DEVICES]",
        "",
        &rows,
        &["device_index", "set_mode", "set_trigger_condition"],
    );

    let source = format!(
        r#"/** @file Selected WdgIf static device routing table. */
{includes}#include "WdgIf_Cfg.h"
#include "Wdg.h"
{versions}{checks}{private_data}{config_start}{devices_table}
{config_stop}{public_data}{config_start}const WDGIF_SEC_CONFIG_DATA WdgIf_ConfigType WdgIf_Config = {{
    .devices = wdgif_devices,
    .device_count = WDGIF_NUMBER_OF_DEVICES,
    .dev_error_detect = {det},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("WdgIf_PBcfg.c", "WdgIf_Cfg.h", "WDGIF")
            + &c_layout::release_check("WdgIf_PBcfg.c", "Wdg.h", "WDG")
            + &c_layout::release_check("WdgIf_PBcfg.c", "WdgIf_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("WDGIF", "WdgIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop =
            c_layout::section("WDGIF", "WdgIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
    );
    outputs.emit(ECU, "src/WdgIf_PBcfg.c", source)
}

fn emit_wdg_m(
    config: &WdgMContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "WDGM_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_WdgM_00300: WdgMDevErrorDetect.",
        ),
        (
            "WDGM_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_WdgM_00395: WdgMVersionInfoApi.",
        ),
        (
            "WDGM_IMMEDIATE_RESET",
            std_switch(config.immediate_reset),
            "ECUC_WdgM_00301: WdgMImmediateReset.",
        ),
        (
            "WDGM_OFF_MODE_ENABLED",
            std_switch(config.off_mode_enabled),
            "ECUC_WdgM_00302: WdgMOffModeEnabled.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let mut handles = Vec::new();
    for se in &config.entities {
        handles.push((
            symbolic_names::name("WdgM", "WdgMSupervisedEntity", &se.path),
            format!("{}u", se.id),
        ));
        for cp in &se.checkpoints {
            handles.push((
                symbolic_names::name("WdgM", "WdgMCheckpoint", &cp.path),
                format!("{}u", cp.id),
            ));
        }
    }
    for mode in &config.modes {
        handles.push((
            symbolic_names::name("WdgM", "WdgMMode", &mode.path),
            format!("{}u", mode.id),
        ));
    }
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated WdgM symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let any_deadlines = config.modes.iter().any(|m| !m.deadlines.is_empty());
    let mut header_funcs = String::new();
    if any_deadlines {
        header_funcs.push_str(&format!(
            r#"{banner}{code_start}/** Read an OS counter value for WdgM deadline supervision.
 * @param[in] CounterID Configured OS counter identifier.
 * @param[out] Value Destination tick value written on E_OK.
 * @return E_OK on success, or E_NOT_OK on counter read failure.
 * Preconditions: OS counter CounterID is active.
 * Context: WdgM checkpoint callback outside WDGM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Value; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_OsGetCounterValue(WdgM_CounterIdType CounterID, WdgM_TickType *Value);

/** Read elapsed OS counter ticks for WdgM deadline supervision.
 * @param[in] CounterID Configured OS counter identifier.
 * @param[in,out] Value Previous counter tick, updated to current tick on E_OK.
 * @param[out] ElapsedValue Elapsed tick count written on E_OK.
 * @return E_OK on success, or E_NOT_OK on counter read failure.
 * Preconditions: OS counter CounterID is active and pointers are non-NULL.
 * Context: WdgM checkpoint or MainFunction outside WDGM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Value and ElapsedValue; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType
WdgM_OsGetElapsedValue(WdgM_CounterIdType CounterID, WdgM_TickType *Value, WdgM_TickType *ElapsedValue);
{code_stop}"#,
            banner = c_layout::banner("Public Functions & Callbacks"),
            code_start = c_layout::section("WDGM", "WdgM", "CODE", true),
            code_stop = c_layout::section("WDGM", "WdgM", "CODE", false),
        ));
    }

    let header_body = format!(
        r#"{includes}#include "WdgM.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable WdgM configuration. */
extern const WDGM_SEC_CONFIG_DATA WdgM_ConfigType WdgM_Config;
{config_stop}{header_funcs}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("WdgM_Cfg.h", "WdgM.h", "WDGM")
            + &c_layout::release_check("WdgM_Cfg.h", "WdgM_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("WDGM", "WdgM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("WDGM", "WdgM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/WdgM_Cfg.h",
        format!(
            "/** @file Generated WdgM pre-compile configuration and symbolic handles. */\n{}",
            c_layout::header("WDGM_CFG_H", &header_body)
        ),
    )?;

    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    let mut public_functions = String::new();
    let (get_counter_fn, get_elapsed_fn) = if any_deadlines {
        extra_includes.push_str("#include \"Os.h\"\n");
        extra_checks.push_str(&c_layout::release_check("WdgM_PBcfg.c", "Os.h", "OS"));
        public_functions.push_str(&format!(
            r#"{banner}{code_start}WDGM_SEC_CODE Std_ReturnType WdgM_OsGetCounterValue(WdgM_CounterIdType CounterID, WdgM_TickType *Value)
{{
    TickType tick = 0u;
    const StatusType status = GetCounterValue((CounterType)CounterID, &tick);
    if ((status == E_OK) && (Value != NULL_PTR))
    {{
        *Value = (WdgM_TickType)tick;
    }}
    return (status == E_OK) ? E_OK : E_NOT_OK;
}}

WDGM_SEC_CODE Std_ReturnType
WdgM_OsGetElapsedValue(WdgM_CounterIdType CounterID, WdgM_TickType *Value, WdgM_TickType *ElapsedValue)
{{
    Std_ReturnType result = E_NOT_OK;
    if ((Value != NULL_PTR) && (ElapsedValue != NULL_PTR))
    {{
        TickType previous = (TickType)(*Value);
        TickType elapsed = 0u;
        const StatusType status = GetElapsedValue((CounterType)CounterID, &previous, &elapsed);
        if (status == E_OK)
        {{
            *Value = (WdgM_TickType)previous;
            *ElapsedValue = (WdgM_TickType)elapsed;
            result = E_OK;
        }}
    }}
    return result;
}}
{code_stop}"#,
            banner = c_layout::banner("Public Functions & Callbacks"),
            code_start = c_layout::section("WDGM", "WdgM", "CODE", true),
            code_stop = c_layout::section("WDGM", "WdgM", "CODE", false),
        ));
        ("&WdgM_OsGetCounterValue", "&WdgM_OsGetElapsedValue")
    } else {
        ("NULL_PTR", "NULL_PTR")
    };

    let mut private_data = String::new();
    let mut se_rows = Vec::new();
    for (idx, se) in config.entities.iter().enumerate() {
        let cps: Vec<c_layout::Item> = se
            .checkpoints
            .iter()
            .map(|c| c_layout::Item::Value(format!("{}u", c.id)))
            .collect();
        private_data.push_str(&c_layout::initializer(
            &format!(
                "static const WDGM_SEC_CONFIG_DATA WdgM_CheckpointIdType wdgm_se_{idx}_cps[{}u]",
                se.checkpoints.len()
            ),
            "",
            &cps,
        ));
        private_data.push('\n');
        se_rows.push(c_layout::Item::Row(vec![
            format!("{}u", se.id),
            format!("wdgm_se_{idx}_cps"),
            format!("{}u", se.checkpoints.len()),
        ]));
    }
    private_data.push_str(&c_layout::labeled_initializer(
        &format!(
            "static const WDGM_SEC_CONFIG_DATA WdgM_SupervisedEntityConfigType wdgm_entities[{}u]",
            config.entities.len()
        ),
        "",
        &se_rows,
        &["se_id", "checkpoints", "checkpoint_count"],
    ));
    private_data.push('\n');

    let mut mode_rows = Vec::new();
    for (midx, mode) in config.modes.iter().enumerate() {
        let (lp_expr, lp_cnt) = if mode.local_status_params.is_empty() {
            ("NULL_PTR".to_owned(), 0usize)
        } else {
            let rows: Vec<c_layout::Item> = mode
                .local_status_params
                .iter()
                .map(|lp| {
                    c_layout::Item::Row(vec![
                        format!("{}u", lp.se_id),
                        format!("{}u", lp.failed_alive_ref_cycle_tol),
                    ])
                })
                .collect();
            private_data.push_str(&c_layout::labeled_initializer(
                &format!(
                    "static const WDGM_SEC_CONFIG_DATA WdgM_LocalStatusParamType wdgm_m{midx}_local[{}u]",
                    mode.local_status_params.len()
                ),
                "",
                &rows,
            &["se_id", "failed_alive_ref_cycle_tol"]));
            private_data.push('\n');
            (
                format!("wdgm_m{midx}_local"),
                mode.local_status_params.len(),
            )
        };

        let (alive_expr, alive_cnt) = if mode.alive_supervisions.is_empty() {
            ("NULL_PTR".to_owned(), 0usize)
        } else {
            let rows: Vec<c_layout::Item> = mode
                .alive_supervisions
                .iter()
                .map(|a| {
                    c_layout::Item::Row(vec![
                        format!("{}u", a.se_id),
                        format!("{}u", a.checkpoint_id),
                        format!("{}u", a.expected_indications),
                        format!("{}u", a.min_margin),
                        format!("{}u", a.max_margin),
                        format!("{}u", a.supervision_ref_cycle),
                    ])
                })
                .collect();
            private_data.push_str(&c_layout::labeled_initializer(
                &format!(
                    "static const WDGM_SEC_CONFIG_DATA WdgM_AliveSupervisionConfigType wdgm_m{midx}_alive[{}u]",
                    mode.alive_supervisions.len()
                ),
                "",
                &rows,
            &["se_id", "checkpoint_id", "expected_indications", "min_margin", "max_margin", "supervision_ref_cycle"]));
            private_data.push('\n');
            (format!("wdgm_m{midx}_alive"), mode.alive_supervisions.len())
        };

        let (dl_expr, dl_cnt) = if mode.deadlines.is_empty() {
            ("NULL_PTR".to_owned(), 0usize)
        } else {
            let rows: Vec<c_layout::Item> = mode
                .deadlines
                .iter()
                .map(|d| {
                    c_layout::Item::Row(vec![
                        format!("{}u", d.se_id),
                        format!("{}u", d.start_cp_id),
                        format!("{}u", d.stop_cp_id),
                        format!("{}u", d.os_counter_id),
                        format!("{}u", d.min_ticks),
                        format!("{}u", d.max_ticks),
                    ])
                })
                .collect();
            private_data.push_str(&c_layout::labeled_initializer(
                &format!(
                    "static const WDGM_SEC_CONFIG_DATA WdgM_DeadlineSupervisionConfigType wdgm_m{midx}_deadlines[{}u]",
                    mode.deadlines.len()
                ),
                "",
                &rows,
            &["se_id", "start_cp_id", "stop_cp_id", "os_counter_id", "min_ticks", "max_ticks"]));
            private_data.push('\n');
            (format!("wdgm_m{midx}_deadlines"), mode.deadlines.len())
        };

        let (lg_expr, lg_cnt) = if mode.logical_graphs.is_empty() {
            ("NULL_PTR".to_owned(), 0usize)
        } else {
            let mut g_rows = Vec::new();
            for (gidx, graph) in mode.logical_graphs.iter().enumerate() {
                let (n_expr, n_cnt) = if graph.nodes.is_empty() {
                    ("NULL_PTR".to_owned(), 0usize)
                } else {
                    let n_rows: Vec<c_layout::Item> = graph
                        .nodes
                        .iter()
                        .map(|n| {
                            c_layout::Item::Row(vec![
                                format!("{}u", n.se_id),
                                format!("{}u", n.checkpoint_id),
                                bool_lit(n.is_initial).into(),
                                bool_lit(n.is_final).into(),
                            ])
                        })
                        .collect();
                    private_data.push_str(&c_layout::labeled_initializer(
                        &format!(
                            "static const WDGM_SEC_CONFIG_DATA WdgM_LogicalNodeConfigType wdgm_m{midx}_g{gidx}_nodes[{}u]",
                            graph.nodes.len()
                        ),
                        "",
                        &n_rows,
                    &["se_id", "checkpoint_id", "is_initial", "is_final"]));
                    private_data.push('\n');
                    (format!("wdgm_m{midx}_g{gidx}_nodes"), graph.nodes.len())
                };
                let (t_expr, t_cnt) = if graph.transitions.is_empty() {
                    ("NULL_PTR".to_owned(), 0usize)
                } else {
                    let t_rows: Vec<c_layout::Item> = graph
                        .transitions
                        .iter()
                        .map(|t| {
                            c_layout::Item::Row(vec![
                                format!("{}u", t.src_se_id),
                                format!("{}u", t.src_cp_id),
                                format!("{}u", t.dst_se_id),
                                format!("{}u", t.dst_cp_id),
                            ])
                        })
                        .collect();
                    private_data.push_str(&c_layout::labeled_initializer(
                        &format!(
                            "static const WDGM_SEC_CONFIG_DATA WdgM_LogicalTransitionConfigType wdgm_m{midx}_g{gidx}_tr[{}u]",
                            graph.transitions.len()
                        ),
                        "",
                        &t_rows,
                    &["src_se_id", "src_cp_id", "dst_se_id", "dst_cp_id"]));
                    private_data.push('\n');
                    (format!("wdgm_m{midx}_g{gidx}_tr"), graph.transitions.len())
                };
                g_rows.push(c_layout::Item::Row(vec![
                    n_expr,
                    format!("{n_cnt}u"),
                    t_expr,
                    format!("{t_cnt}u"),
                ]));
            }
            private_data.push_str(&c_layout::labeled_initializer(
                &format!(
                    "static const WDGM_SEC_CONFIG_DATA WdgM_LogicalGraphConfigType wdgm_m{midx}_graphs[{}u]",
                    mode.logical_graphs.len()
                ),
                "",
                &g_rows,
            &["nodes", "node_count", "transitions", "transition_count"]));
            private_data.push('\n');
            (format!("wdgm_m{midx}_graphs"), mode.logical_graphs.len())
        };

        let (tr_expr, tr_cnt) = if mode.triggers.is_empty() {
            ("NULL_PTR".to_owned(), 0usize)
        } else {
            let rows: Vec<c_layout::Item> = mode
                .triggers
                .iter()
                .map(|tr| {
                    c_layout::Item::Row(vec![
                        format!("{}u", tr.wdg_device_index),
                        tr.wdg_mode.c_literal().into(),
                        format!("{}u", tr.trigger_condition_ms),
                    ])
                })
                .collect();
            private_data.push_str(&c_layout::labeled_initializer(
                &format!(
                    "static const WDGM_SEC_CONFIG_DATA WdgM_TriggerConfigType wdgm_m{midx}_triggers[{}u]",
                    mode.triggers.len()
                ),
                "",
                &rows,
            &["wdg_device_index", "wdg_mode", "trigger_condition_ms"]));
            private_data.push('\n');
            (format!("wdgm_m{midx}_triggers"), mode.triggers.len())
        };

        mode_rows.push(c_layout::Item::Row(vec![
            format!("{}u", mode.id),
            format!("{}u", mode.expired_supervision_cycle_tol),
            lp_expr,
            format!("{lp_cnt}u"),
            alive_expr,
            format!("{alive_cnt}u"),
            dl_expr,
            format!("{dl_cnt}u"),
            lg_expr,
            format!("{lg_cnt}u"),
            tr_expr,
            format!("{tr_cnt}u"),
        ]));
    }
    private_data.push_str(&c_layout::labeled_initializer(
        &format!(
            "static const WDGM_SEC_CONFIG_DATA WdgM_ModeConfigType wdgm_modes[{}u]",
            config.modes.len()
        ),
        "",
        &mode_rows,
        &[
            "mode_id",
            "expired_supervision_cycle_tol",
            "local_status_params",
            "local_status_param_count",
            "alive_supervisions",
            "alive_count",
            "deadlines",
            "deadline_count",
            "logical_graphs",
            "logical_graph_count",
            "triggers",
            "trigger_count",
        ],
    ));
    private_data.push('\n');

    let source = format!(
        r#"/** @file Selected WdgM post-build supervision and trigger configuration. */
{includes}#include "WdgM_Cfg.h"
{extra_includes}{versions}{checks}{private_banner}{config_start}{private_data}{config_stop}{public_banner}{config_start}const WDGM_SEC_CONFIG_DATA WdgM_ConfigType WdgM_Config = {{
    .initial_mode = {init_mode}u,
    .entities = wdgm_entities,
    .entity_count = {entity_count}u,
    .modes = wdgm_modes,
    .mode_count = {mode_count}u,
    .dev_error_detect = {det},
    .off_mode_enabled = {off_mode},
    .enable_timeout_detection = {timeout_det},
    .immediate_reset = {immediate_reset},
    .get_counter_value = {get_counter_fn},
    .get_elapsed_value = {get_elapsed_fn},
}};
{config_stop}{public_functions}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("WdgM_PBcfg.c", "WdgM_Cfg.h", "WDGM")
            + &c_layout::release_check("WdgM_PBcfg.c", "WdgM_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_banner = c_layout::banner("Private Data"),
        public_banner = c_layout::banner("Public Data"),
        config_start = c_layout::section("WDGM", "WdgM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("WDGM", "WdgM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        init_mode = config.initial_mode_id,
        entity_count = config.entities.len(),
        mode_count = config.modes.len(),
        det = bool_lit(config.dev_error_detect),
        off_mode = bool_lit(config.off_mode_enabled),
        timeout_det = bool_lit(config.enable_timeout_detection),
        immediate_reset = bool_lit(config.immediate_reset),
    );
    outputs.emit(ECU, "src/WdgM_PBcfg.c", source)
}
