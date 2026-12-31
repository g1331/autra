//! Emit the validated GPT MCAL configuration header and post-build channel table.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::gpt::GptContract;
use crate::integration::inspect::os_timing::Counter;
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn emit(
    config: &GptContract,
    counters: &[Counter],
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut os_bindings = BTreeMap::new();
    for counter in counters {
        if let Some(driver) = &counter.gpt_driver {
            os_bindings.insert(
                driver.channel_path.as_str(),
                driver.notification_symbol.as_str(),
            );
        }
    }

    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "GPT_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Gpt_00321: GptDevErrorDetect.",
        ),
        (
            "GPT_DEINIT_API",
            std_switch(config.deinit_api),
            "ECUC_Gpt_00314: GptDeinitApi.",
        ),
        (
            "GPT_ENABLE_DISABLE_NOTIFICATION_API",
            std_switch(config.enable_disable_notification_api),
            "ECUC_Gpt_00315: GptEnableDisableNotificationApi.",
        ),
        (
            "GPT_TIME_ELAPSED_API",
            std_switch(config.time_elapsed_api),
            "ECUC_Gpt_00317: GptTimeElapsedApi.",
        ),
        (
            "GPT_TIME_REMAINING_API",
            std_switch(config.time_remaining_api),
            "ECUC_Gpt_00318: GptTimeRemainingApi.",
        ),
        (
            "GPT_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Gpt_00319: GptVersionInfoApi.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }
    macros.push_str(&format!(
        "#define GPT_CHANNEL_COUNT {}u /**< Number of configured GPT timer channels. */\n",
        config.channels.len()
    ));

    let symbolic_handles: Vec<_> = config
        .channels
        .iter()
        .map(|channel| {
            (
                symbolic_names::name("Gpt", "GptChannelConfiguration", &channel.path),
                format!("{}u", channel.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &symbolic_handles,
        "Generated GPT channel symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let mut callback_symbols = BTreeSet::new();
    let mut rows = Vec::new();
    for channel in &config.channels {
        let handle = symbolic_names::name("Gpt", "GptChannelConfiguration", &channel.path);
        let mode = if channel.continuous {
            "GPT_CH_MODE_CONTINUOUS"
        } else {
            "GPT_CH_MODE_ONESHOT"
        };
        let callback = os_bindings
            .get(channel.path.as_str())
            .copied()
            .or(channel.notification.as_deref());
        let callback_expr = if let Some(symbol) = callback {
            callback_symbols.insert(symbol);
            format!("&{symbol}")
        } else {
            "NULL_PTR".to_owned()
        };
        rows.push(c_layout::Item::Row(vec![
            handle,
            mode.into(),
            format!("{}u", channel.tick_frequency_hz),
            format!("{}u", channel.tick_value_max),
            callback_expr,
        ]));
    }
    let channels_table = c_layout::labeled_initializer(
        "static const GPT_SEC_CONFIG_DATA Gpt_ChannelConfigType gpt_channels[GPT_CHANNEL_COUNT]",
        "",
        &rows,
        &[
            "channel_id",
            "mode",
            "tick_frequency_hz",
            "tick_value_max",
            "notification",
        ],
    );
    let gpt_config = c_layout::labeled_initializer(
        "const GPT_SEC_CONFIG_DATA Gpt_ConfigType Gpt_Config",
        "",
        &[
            c_layout::Item::Value("gpt_channels".into()),
            c_layout::Item::Value("GPT_CHANNEL_COUNT".into()),
        ],
        &["channels", "channel_count"],
    );

    let mut functions = String::new();
    if !callback_symbols.is_empty() {
        functions.push_str(&c_layout::banner("Public Functions & Callbacks"));
        functions.push_str(&c_layout::section("GPT", "Gpt", "CODE", true));
        for (index, symbol) in callback_symbols.iter().enumerate() {
            if index != 0 {
                functions.push('\n');
            }
            functions.push_str(&format!(
                r#"/** Notification callback invoked when the bound GPT channel expires.
 * @par Return
 * None.
 * Preconditions: GPT driver initialized and channel notification enabled.
 * Context: Timer expiry callback outside GPT exclusive areas.
 * Reentrancy: Dependent on bound notification consumer.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void {symbol}(void);
"#
            ));
        }
        functions.push_str(&c_layout::section("GPT", "Gpt", "CODE", false));
    }

    let header = format!(
        r#"{includes}#include "Gpt.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable GPT driver configuration. */
extern const GPT_SEC_CONFIG_DATA Gpt_ConfigType Gpt_Config;
{config_stop}{functions}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Gpt_Cfg.h", "Gpt.h", "GPT")
            + &c_layout::release_check("Gpt_Cfg.h", "Gpt_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("GPT", "Gpt", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("GPT", "Gpt", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/Gpt_Cfg.h",
        format!(
            "/** @file Generated GPT MCAL pre-compile configuration and channel handles. */\n{}",
            c_layout::header("GPT_CFG_H", &header)
        ),
    )?;

    let source = format!(
        r#"/** @file Selected GPT MCAL channel configuration table. */
{includes}#include "Gpt_Cfg.h"
{versions}{checks}{private_data}{config_start}{channels_table}
{config_stop}{public_data}{config_start}{gpt_config}
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Gpt_PBcfg.c", "Gpt_Cfg.h", "GPT")
            + &c_layout::release_check("Gpt_PBcfg.c", "Gpt_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("GPT", "Gpt", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("GPT", "Gpt", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(ECU, "src/Gpt_PBcfg.c", source)
}
