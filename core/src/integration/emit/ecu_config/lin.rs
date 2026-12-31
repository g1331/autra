//! Emit validated R24-11 LIN stack configuration headers and post-build tables
//! (Lin, LinTrcv, LinIf, LinSM).
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::lin::{
    LinContract, LinIfContract, LinIfFrameDirection, LinIfFrameKind, LinSMContract,
    LinStackContract, LinTrcvContract,
};

fn std_switch(enabled: bool) -> &'static str {
    if enabled { "STD_ON" } else { "STD_OFF" }
}

fn bool_lit(value: bool) -> &'static str {
    if value { "TRUE" } else { "FALSE" }
}

pub(super) fn emit(
    stack: &LinStackContract,
    ecum_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    if let Some(lin) = &stack.lin {
        emit_lin(lin, ecum_enabled, outputs)?;
    }
    if let Some(lin_trcv) = &stack.lin_trcv {
        emit_lin_trcv(lin_trcv, ecum_enabled, outputs)?;
    }
    if let Some(lin_if) = &stack.lin_if {
        emit_lin_if(lin_if, stack.lin_sm.is_some(), outputs)?;
    }
    if let Some(lin_sm) = &stack.lin_sm {
        emit_lin_sm(lin_sm, outputs)?;
    }
    Ok(())
}

fn emit_lin(
    config: &LinContract,
    ecum_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "LIN_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Lin_00066: LinDevErrorDetect.",
        ),
        (
            "LIN_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Lin_00067: LinVersionInfoApi.",
        ),
        (
            "LIN_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "ECUC_Lin_00069: Number of configured LinChannel instances.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }
    let handles: Vec<_> = config
        .channels
        .iter()
        .map(|ch| {
            (
                symbolic_names::name("Lin", "LinChannel", &ch.path),
                format!("{}u", ch.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated Lin channel symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "Lin.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable Lin driver configuration. */
extern const LIN_SEC_CONFIG_DATA Lin_ConfigType Lin_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Lin_Cfg.h", "Lin.h", "LIN")
            + &c_layout::release_check("Lin_Cfg.h", "Lin_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("LIN", "Lin", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("LIN", "Lin", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/Lin_Cfg.h",
        format!(
            "/** @file Generated Lin pre-compile configuration and channel handles. */\n{}",
            c_layout::header("LIN_CFG_H", &header_body)
        ),
    )?;

    let wire_ecum = ecum_enabled
        && config
            .channels
            .iter()
            .any(|ch| ch.wakeup_source_id.is_some());
    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    if wire_ecum {
        extra_includes.push_str("#include \"EcuM.h\"\n");
        extra_checks.push_str(&c_layout::release_check("Lin_PBcfg.c", "EcuM.h", "ECUM"));
    }

    let mut rows = Vec::new();
    for ch in &config.channels {
        let handle = symbolic_names::name("Lin", "LinChannel", &ch.path);
        let (wu_mask, wu_cb) = match (wire_ecum, ch.wakeup_source_id) {
            (true, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "&EcuM_SetWakeupEvent"),
            (false, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "NULL_PTR"),
            (_, None) => ("0u".to_owned(), "NULL_PTR"),
        };
        rows.push(c_layout::Item::Row(vec![
            handle,
            format!("{}u", ch.baudrate),
            bool_lit(ch.wakeup_support).into(),
            wu_mask,
            wu_cb.into(),
        ]));
    }
    let channels_table = c_layout::labeled_initializer(
        "static const LIN_SEC_CONFIG_DATA Lin_ChannelConfigType lin_pbcfg_channels[LIN_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "channel_id",
            "baudrate",
            "wakeup_support",
            "wakeup_source_mask",
            "wakeup_notification",
        ],
    );

    let source = format!(
        r#"/** @file Selected Lin channel configuration table. */
{includes}#include "Lin_Cfg.h"
{extra_includes}{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}const LIN_SEC_CONFIG_DATA Lin_ConfigType Lin_Config = {{
    .channels = lin_pbcfg_channels,
    .channel_count = LIN_CHANNEL_COUNT,
    .dev_error_detect = {det},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Lin_PBcfg.c", "Lin_Cfg.h", "LIN")
            + &c_layout::release_check("Lin_PBcfg.c", "Lin_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("LIN", "Lin", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("LIN", "Lin", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
    );
    outputs.emit(ECU, "src/Lin_PBcfg.c", source)
}

fn emit_lin_trcv(
    config: &LinTrcvContract,
    ecum_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "LINTRCV_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_LinTrcv_00001: LinTrcvDevErrorDetect.",
        ),
        (
            "LINTRCV_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_LinTrcv_00003: LinTrcvVersionInfoApi.",
        ),
        (
            "LINTRCV_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "ECUC_LinTrcv_00091: Number of configured LinTrcvChannel instances.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }
    let handles: Vec<_> = config
        .channels
        .iter()
        .map(|ch| {
            (
                symbolic_names::name("LinTrcv", "LinTrcvChannel", &ch.path),
                format!("{}u", ch.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated LinTrcv channel symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "LinTrcv.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable LinTrcv driver configuration. */
extern const LINTRCV_SEC_CONFIG_DATA LinTrcv_ConfigType LinTrcv_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinTrcv_Cfg.h", "LinTrcv.h", "LINTRCV")
            + &c_layout::release_check("LinTrcv_Cfg.h", "LinTrcv_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section(
            "LINTRCV",
            "LinTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true
        ),
        config_stop = c_layout::section(
            "LINTRCV",
            "LinTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
    );
    outputs.emit(
        ECU,
        "include/LinTrcv_Cfg.h",
        format!(
            "/** @file Generated LinTrcv pre-compile configuration and channel handles. */\n{}",
            c_layout::header("LINTRCV_CFG_H", &header_body)
        ),
    )?;

    let wire_ecum = ecum_enabled
        && config
            .channels
            .iter()
            .any(|ch| ch.wakeup_source_id.is_some());
    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    if wire_ecum {
        extra_includes.push_str("#include \"EcuM.h\"\n");
        extra_checks.push_str(&c_layout::release_check(
            "LinTrcv_PBcfg.c",
            "EcuM.h",
            "ECUM",
        ));
    }

    let mut rows = Vec::new();
    for ch in &config.channels {
        let handle = symbolic_names::name("LinTrcv", "LinTrcvChannel", &ch.path);
        let (wu_mask, wu_cb) = match (wire_ecum, ch.wakeup_source_id) {
            (true, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "&EcuM_SetWakeupEvent"),
            (false, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "NULL_PTR"),
            (_, None) => ("0u".to_owned(), "NULL_PTR"),
        };
        rows.push(c_layout::Item::Row(vec![
            handle,
            bool_lit(ch.used).into(),
            bool_lit(ch.wakeup_by_bus_used).into(),
            wu_mask,
            wu_cb.into(),
        ]));
    }
    let channels_table = c_layout::labeled_initializer(
        "static const LINTRCV_SEC_CONFIG_DATA LinTrcv_ChannelConfigType lintrcv_pbcfg_channels[LINTRCV_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "channel_id",
            "channel_used",
            "wakeup_by_bus_used",
            "wakeup_source_mask",
            "wakeup_notification",
        ],
    );

    let source = format!(
        r#"/** @file Selected LinTrcv channel configuration table. */
{includes}#include "LinTrcv_Cfg.h"
{extra_includes}{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}const LINTRCV_SEC_CONFIG_DATA LinTrcv_ConfigType LinTrcv_Config = {{
    .channels = lintrcv_pbcfg_channels,
    .channel_count = LINTRCV_CHANNEL_COUNT,
    .dev_error_detect = {det},
    .wakeup_support = {wu},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinTrcv_PBcfg.c", "LinTrcv_Cfg.h", "LINTRCV")
            + &c_layout::release_check("LinTrcv_PBcfg.c", "LinTrcv_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section(
            "LINTRCV",
            "LinTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true
        ),
        config_stop = c_layout::section(
            "LINTRCV",
            "LinTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
        det = bool_lit(config.dev_error_detect),
        wu = bool_lit(config.wakeup_support),
    );
    outputs.emit(ECU, "src/LinTrcv_PBcfg.c", source)
}

fn emit_lin_if(
    config: &LinIfContract,
    linsm_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "LINIF_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_LinIf_00010: LinIfDevErrorDetect.",
        ),
        (
            "LINIF_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_LinIf_00053: LinIfVersionInfoApi.",
        ),
        (
            "LINIF_TRCV_DRIVER_SUPPORTED",
            std_switch(config.trcv_driver_supported),
            "ECUC_LinIf_00635: LinIfTrcvDriverSupported.",
        ),
        (
            "LINIF_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "ECUC_LinIf_00364: Number of configured LinIfChannel instances.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let mut handles = Vec::new();
    for ch in &config.channels {
        for sched in &ch.schedules {
            handles.push((
                symbolic_names::name("LinIf", "LinIfScheduleTable", &sched.path),
                format!("{}u", sched.handle),
            ));
        }
        for frame in &ch.frames {
            if frame.direction == LinIfFrameDirection::Tx && frame.pdu_ref.is_some() {
                handles.push((
                    symbolic_names::name("LinIf", "LinIfTxPdu", &frame.path),
                    format!("{}u", frame.tx_pdu_id),
                ));
            }
        }
    }
    if !handles.is_empty() {
        macros.push_str(&c_layout::required_defines(
            &handles,
            "Generated LinIf schedule table or TX PDU symbolic handle.",
            "TPS_ECUC_02108",
        ));
    }

    let header_body = format!(
        r#"{includes}#include "LinIf.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable LinIf configuration. */
extern const LINIF_SEC_CONFIG_DATA LinIf_ConfigType LinIf_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinIf_Cfg.h", "LinIf.h", "LINIF")
            + &c_layout::release_check("LinIf_Cfg.h", "LinIf_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("LINIF", "LinIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop =
            c_layout::section("LINIF", "LinIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/LinIf_Cfg.h",
        format!(
            "/** @file Generated LinIf pre-compile configuration and symbolic handles. */\n{}",
            c_layout::header("LINIF_CFG_H", &header_body)
        ),
    )?;

    let mut ch_rows = Vec::new();
    let mut frame_rows = Vec::new();
    let mut sched_rows = Vec::new();
    let mut entry_rows = Vec::new();
    let mut frame_offset = 0u16;
    let mut sched_offset = 0u16;
    let mut entry_offset = 0u16;

    for ch in &config.channels {
        let ch_frame_offset = frame_offset;
        for frame in &ch.frames {
            let cs = if frame.enhanced_checksum {
                "LIN_ENHANCED_CS"
            } else {
                "LIN_CLASSIC_CS"
            };
            let kind = match frame.kind {
                LinIfFrameKind::Unconditional => "LINIF_FRAME_UNCONDITIONAL",
                LinIfFrameKind::Mrf => "LINIF_FRAME_MRF",
                LinIfFrameKind::Srf => "LINIF_FRAME_SRF",
            };
            let dir = match frame.direction {
                LinIfFrameDirection::Tx => "LINIF_PDU_TX",
                LinIfFrameDirection::Rx => "LINIF_PDU_RX",
                LinIfFrameDirection::Internal => "LINIF_PDU_INTERNAL",
            };
            frame_rows.push(c_layout::Item::Row(vec![
                format!("0x{:02X}u", frame.pid),
                cs.into(),
                format!("{}u", frame.dl),
                kind.into(),
                dir.into(),
                format!("{}u", frame.tx_pdu_id),
                format!("{}u", frame.upper_pdu_id),
                bool_lit(frame.use_trigger_transmit).into(),
                frame.tx_buffer_slot.map_or_else(
                    || "LINIF_INVALID_TX_BUFFER_SLOT".into(),
                    |slot| format!("{slot}u"),
                ),
            ]));
            frame_offset = frame_offset.saturating_add(1);
        }
        let ch_sched_offset = sched_offset;
        for sched in &ch.schedules {
            let run_mode = if sched.run_once {
                "LINIF_RUN_ONCE"
            } else {
                "LINIF_RUN_CONTINUOUS"
            };
            let resume = if sched.continue_at_it_point {
                "LINIF_CONTINUE_AT_IT_POINT"
            } else {
                "LINIF_START_FROM_BEGINNING"
            };
            let s_entry_offset = entry_offset;
            for entry in &sched.entries {
                let global_frame_idx = ch_frame_offset.saturating_add(entry.frame_index);
                entry_rows.push(c_layout::Item::Row(vec![
                    format!("{global_frame_idx}u"),
                    format!("{}u", entry.delay_ticks),
                ]));
                entry_offset = entry_offset.saturating_add(1);
            }
            sched_rows.push(c_layout::Item::Row(vec![
                format!("{}u", sched.handle),
                run_mode.into(),
                resume.into(),
                format!("{s_entry_offset}u"),
                format!("{}u", sched.entries.len()),
            ]));
            sched_offset = sched_offset.saturating_add(1);
        }
        ch_rows.push(c_layout::Item::Row(vec![
            format!("{}u", ch.comm_channel_handle),
            format!("{}u", ch.lin_channel_id),
            bool_lit(ch.trcv_channel_id.is_some()).into(),
            format!("{}u", ch.trcv_channel_id.unwrap_or(0)),
            format!("{ch_frame_offset}u"),
            format!("{}u", ch.frames.len()),
            format!("{ch_sched_offset}u"),
            format!("{}u", ch.schedules.len()),
        ]));
    }

    let mut extra_includes = String::from("#include \"PduR_LinIf.h\"\n");
    let mut extra_checks = c_layout::release_check("LinIf_PBcfg.c", "PduR_LinIf.h", "PDUR");
    if linsm_enabled {
        extra_includes.push_str("#include \"LinSM_Cbk.h\"\n");
        extra_checks.push_str(&c_layout::release_check(
            "LinIf_PBcfg.c",
            "LinSM_Cbk.h",
            "LINSM",
        ));
    }

    let mut tables = String::new();
    tables.push_str(&c_layout::labeled_initializer(
        "static const LINIF_SEC_CONFIG_DATA LinIf_ChannelConfigType linif_pbcfg_channels[LINIF_CHANNEL_COUNT]",
        "",
        &ch_rows,
    &["comm_channel", "lin_channel", "has_trcv", "trcv_channel", "frame_offset", "frame_count", "schedule_offset", "schedule_count"]));
    tables.push_str("\n\n");
    let frames_ptr = if frame_offset > 0 {
        tables.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const LINIF_SEC_CONFIG_DATA LinIf_FrameConfigType linif_pbcfg_frames[{frame_offset}u]"
            ),
            "",
            &frame_rows,
        &["pid", "cs_model", "data_length", "kind", "direction", "tx_pdu_id", "upper_pdu_id", "use_trigger_transmit", "tx_buffer_slot"]));
        tables.push('\n');
        "linif_pbcfg_frames"
    } else {
        "NULL_PTR"
    };
    let scheds_ptr = if sched_offset > 0 {
        tables.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const LINIF_SEC_CONFIG_DATA LinIf_ScheduleTableType linif_pbcfg_schedules[{sched_offset}u]"
            ),
            "",
            &sched_rows,
        &["handle", "run_mode", "resume_pos", "entry_offset", "entry_count"]));
        tables.push('\n');
        "linif_pbcfg_schedules"
    } else {
        "NULL_PTR"
    };
    let entries_ptr = if entry_offset > 0 {
        tables.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const LINIF_SEC_CONFIG_DATA LinIf_ScheduleEntryType linif_pbcfg_entries[{entry_offset}u]"
            ),
            "",
            &entry_rows,
        &["frame_index", "delay_ticks"]));
        tables.push('\n');
        "linif_pbcfg_entries"
    } else {
        "NULL_PTR"
    };
    let (wu_cb, sleep_cb, sched_cb) = if linsm_enabled {
        (
            "&LinSM_WakeupConfirmation",
            "&LinSM_GotoSleepConfirmation",
            "&LinSM_ScheduleRequestConfirmation",
        )
    } else {
        ("NULL_PTR", "NULL_PTR", "NULL_PTR")
    };

    let source = format!(
        r#"/** @file Selected LinIf master schedule table and frame configuration. */
{includes}#include "LinIf_Cfg.h"
{extra_includes}{versions}{checks}{private_data}{config_start}{tables}{config_stop}{public_data}{config_start}const LINIF_SEC_CONFIG_DATA LinIf_ConfigType LinIf_Config = {{
    .channels = linif_pbcfg_channels,
    .channel_count = LINIF_CHANNEL_COUNT,
    .frames = {frames_ptr},
    .frame_count = {frame_offset}u,
    .schedules = {scheds_ptr},
    .schedule_count = {sched_offset}u,
    .entries = {entries_ptr},
    .entry_count = {entry_offset}u,
    .rx_indication = &PduR_LinIfRxIndication,
    .tx_confirmation = &PduR_LinIfTxConfirmation,
    .trigger_transmit = &PduR_LinIfTriggerTransmit,
    .diag_rx_indication = NULL_PTR,
    .diag_tx_confirmation = NULL_PTR,
    .wakeup_confirmation = {wu_cb},
    .sleep_confirmation = {sleep_cb},
    .sched_confirmation = {sched_cb},
    .dev_error_detect = {det},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinIf_PBcfg.c", "LinIf_Cfg.h", "LINIF")
            + &c_layout::release_check("LinIf_PBcfg.c", "LinIf_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("LINIF", "LinIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop =
            c_layout::section("LINIF", "LinIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
    );
    outputs.emit(ECU, "src/LinIf_PBcfg.c", source)
}

fn emit_lin_sm(
    config: &LinSMContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "LINSM_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_LinSM_00206: LinSMDevErrorDetect.",
        ),
        (
            "LINSM_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_LinSM_00140: LinSMVersionInfoApi.",
        ),
        (
            "LINSM_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "ECUC_LinSM_00142: Number of configured LinSMChannel instances.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let mut handles = Vec::new();
    for ch in &config.channels {
        for sched in &ch.schedules {
            handles.push((
                symbolic_names::name("LinSM", "LinSMSchedule", &sched.path),
                format!("{}u", sched.index),
            ));
        }
    }
    if !handles.is_empty() {
        macros.push_str(&c_layout::required_defines(
            &handles,
            "Generated LinSM schedule symbolic handle.",
            "TPS_ECUC_02108",
        ));
    }

    let header_body = format!(
        r#"{includes}#include "LinSM.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable LinSM configuration. */
extern const LINSM_SEC_CONFIG_DATA LinSM_ConfigType LinSM_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinSM_Cfg.h", "LinSM.h", "LINSM")
            + &c_layout::release_check("LinSM_Cfg.h", "LinSM_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("LINSM", "LinSM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop =
            c_layout::section("LINSM", "LinSM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/LinSM_Cfg.h",
        format!(
            "/** @file Generated LinSM pre-compile configuration and schedule handles. */\n{}",
            c_layout::header("LINSM_CFG_H", &header_body)
        ),
    )?;

    let rows: Vec<c_layout::Item> = config
        .channels
        .iter()
        .map(|ch| {
            c_layout::Item::Row(vec![
                format!("{}u", ch.comm_channel_handle),
                format!("{}u", ch.confirmation_timeout_ticks),
                bool_lit(ch.trcv_passive_mode).into(),
                format!("{}u", ch.max_schedule_index),
            ])
        })
        .collect();
    let channels_table = c_layout::labeled_initializer(
        "static const LINSM_SEC_CONFIG_DATA LinSM_ChannelConfigType linsm_pbcfg_channels[LINSM_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "network",
            "confirmation_timeout",
            "trcv_passive_mode",
            "max_schedule_index",
        ],
    );

    let source = format!(
        r#"/** @file Selected LinSM channel configuration table. */
{includes}#include "LinSM_Cfg.h"
#include "BswM_LinSM.h"
#include "ComM.h"
{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}const LINSM_SEC_CONFIG_DATA LinSM_ConfigType LinSM_Config = {{
    .channels = linsm_pbcfg_channels,
    .channel_count = LINSM_CHANNEL_COUNT,
    .repetition_max = {rep}u,
    .overwrite_pending_schedule = {overwrite},
    .dev_error_detect = {det},
    .comm_mode_indication = &ComM_BusSM_ModeIndication,
    .bswm_state_ind = &BswM_LinSM_CurrentState,
    .bswm_sched_ind = &BswM_LinSM_CurrentSchedule,
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("LinSM_PBcfg.c", "LinSM_Cfg.h", "LINSM")
            + &c_layout::release_check("LinSM_PBcfg.c", "BswM_LinSM.h", "BSWM")
            + &c_layout::release_check("LinSM_PBcfg.c", "ComM.h", "COMM")
            + &c_layout::release_check("LinSM_PBcfg.c", "LinSM_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start =
            c_layout::section("LINSM", "LinSM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop =
            c_layout::section("LINSM", "LinSM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        rep = config.repetition_max,
        overwrite = bool_lit(config.overwrite_pending_schedule),
        det = bool_lit(config.dev_error_detect),
    );
    outputs.emit(ECU, "src/LinSM_PBcfg.c", source)
}
