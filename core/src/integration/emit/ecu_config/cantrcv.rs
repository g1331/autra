//! Emit the validated CanTrcv configuration header and post-build channel table.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::cantrcv::CanTrcvContract;

pub(super) fn emit(
    config: &CanTrcvContract,
    ecum_enabled: bool,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "CANTRCV_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_CanTrcv_00152: CanTrcvDevErrorDetect.",
        ),
        (
            "CANTRCV_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_CanTrcv_00153: CanTrcvVersionInfoApi.",
        ),
        (
            "CANTRCV_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "Number of configured CanTrcv channels.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let handles: Vec<_> = config
        .channels
        .iter()
        .map(|ch| {
            (
                symbolic_names::name("CanTrcv", "CanTrcvChannel", &ch.path),
                format!("{}u", ch.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated CanTrcv channel symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "CanTrcv.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable CanTrcv driver configuration. */
extern const CANTRCV_SEC_CONFIG_DATA CanTrcv_ConfigType CanTrcv_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("CanTrcv_Cfg.h", "CanTrcv.h", "CANTRCV")
            + &c_layout::release_check("CanTrcv_Cfg.h", "CanTrcv_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section(
            "CANTRCV",
            "CanTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true
        ),
        config_stop = c_layout::section(
            "CANTRCV",
            "CanTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
    );
    outputs.emit(
        ECU,
        "include/CanTrcv_Cfg.h",
        format!(
            "/** @file Generated CanTrcv pre-compile configuration and channel handles. */\n{}",
            c_layout::header("CANTRCV_CFG_H", &header_body)
        ),
    )?;

    let wire_ecum = ecum_enabled
        && config
            .channels
            .iter()
            .any(|ch| ch.wakeup_source_id.is_some());
    let mut extra_includes = String::new();
    let mut extra_checks = String::new();
    let indication = if config.channels.iter().any(|ch| ch.can_if.is_some()) {
        extra_includes.push_str("#include \"CanIf_CanTrcv.h\"\n");
        extra_checks.push_str(&c_layout::release_check(
            "CanTrcv_PBcfg.c",
            "CanIf_CanTrcv.h",
            "CANIF",
        ));
        "&CanIf_TrcvModeIndication"
    } else {
        "NULL_PTR"
    };
    if wire_ecum {
        extra_includes.push_str("#include \"EcuM.h\"\n");
        extra_checks.push_str(&c_layout::release_check(
            "CanTrcv_PBcfg.c",
            "EcuM.h",
            "ECUM",
        ));
    }

    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let mut rows = Vec::new();
    for ch in &config.channels {
        let handle = symbolic_names::name("CanTrcv", "CanTrcvChannel", &ch.path);
        let init_state = if ch.init_sleep {
            "CANTRCV_TRCVMODE_SLEEP"
        } else {
            "CANTRCV_TRCVMODE_STANDBY"
        };
        let (wu_mask, wu_cb) = match (wire_ecum, ch.wakeup_source_id) {
            (true, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "&EcuM_SetWakeupEvent"),
            (false, Some(id)) => (format!("(UINT32_C(1) << {id}u)"), "NULL_PTR"),
            (_, None) => ("0u".to_owned(), "NULL_PTR"),
        };
        rows.push(c_layout::Item::Row(vec![
            handle,
            bool_lit(ch.used).into(),
            init_state.into(),
            format!("{}u", ch.max_baudrate_kbps),
            bool_lit(ch.wakeup_by_bus_used).into(),
            wu_mask,
            wu_cb.into(),
            bool_lit(ch.can_if.is_some()).into(),
            format!("{}u", ch.can_if.as_ref().map_or(0, |(_, id)| *id)),
        ]));
    }
    let channels_table = c_layout::labeled_initializer(
        "static const CANTRCV_SEC_CONFIG_DATA CanTrcv_ChannelConfigType cantrcv_channels[CANTRCV_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "channel_id",
            "channel_used",
            "init_state",
            "max_baudrate_kbps",
            "wakeup_by_bus_used",
            "wakeup_source_mask",
            "wakeup_notification",
            "can_if_bound",
            "can_if_id",
        ],
    );

    let source = format!(
        r#"/** @file Selected CanTrcv channel configuration table. */
{includes}#include "CanTrcv_Cfg.h"
{extra_includes}{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}const CANTRCV_SEC_CONFIG_DATA CanTrcv_ConfigType CanTrcv_Config = {{
    .channels = cantrcv_channels,
    .channel_count = CANTRCV_CHANNEL_COUNT,
    .dev_error_detect = {det},
    .wakeup_by_polling = {polling},
    .mode_indication = {indication},
    .control_available = NULL_PTR,
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("CanTrcv_PBcfg.c", "CanTrcv_Cfg.h", "CANTRCV")
            + &c_layout::release_check("CanTrcv_PBcfg.c", "CanTrcv_MemMap.h", "MEMMAP")
            + &extra_checks,
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section(
            "CANTRCV",
            "CanTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true
        ),
        config_stop = c_layout::section(
            "CANTRCV",
            "CanTrcv",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false
        ),
        det = bool_lit(config.dev_error_detect),
        polling = bool_lit(config.wakeup_by_polling),
    );
    outputs.emit(ECU, "src/CanTrcv_PBcfg.c", source)
}
