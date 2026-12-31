//! Emit the validated Adc configuration header and post-build group tables.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::adc::AdcContract;
use std::collections::BTreeSet;

pub(super) fn emit(
    config: &AdcContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "ADC_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Adc_00099: AdcDevErrorDetect.",
        ),
        (
            "ADC_DEINIT_API",
            std_switch(config.deinit_api),
            "ECUC_Adc_00098: AdcDeInitApi.",
        ),
        (
            "ADC_ENABLE_START_STOP_GROUP_API",
            std_switch(config.enable_start_stop_group_api),
            "ECUC_Adc_00102: AdcEnableStartStopGroupApi.",
        ),
        (
            "ADC_GRP_NOTIF_CAPABILITY",
            std_switch(config.grp_notif_capability),
            "ECUC_Adc_00103: AdcGrpNotifCapability.",
        ),
        (
            "ADC_READ_GROUP_API",
            std_switch(config.read_group_api),
            "ECUC_Adc_00106: AdcReadGroupApi.",
        ),
        (
            "ADC_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Adc_00108: AdcVersionInfoApi.",
        ),
        (
            "ADC_GROUP_COUNT",
            &format!("{}u", config.groups.len()),
            "Number of configured Adc channel groups.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let handles: Vec<_> = config
        .groups
        .iter()
        .map(|g| {
            (
                symbolic_names::name("Adc", "AdcGroup", &g.path),
                format!("{}u", g.id),
            )
        })
        .collect();
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated Adc group symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "Adc.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}/** Selected immutable Adc driver configuration. */
extern const ADC_SEC_CONFIG_DATA Adc_ConfigType Adc_Config;
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Adc_Cfg.h", "Adc.h", "ADC")
            + &c_layout::release_check("Adc_Cfg.h", "Adc_MemMap.h", "MEMMAP"),
        data = c_layout::banner("Public Data"),
        config_start = c_layout::section("ADC", "Adc", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("ADC", "Adc", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "include/Adc_Cfg.h",
        format!(
            "/** @file Generated Adc pre-compile configuration and group handles. */\n{}",
            c_layout::header("ADC_CFG_H", &header_body)
        ),
    )?;

    let mut notifications = BTreeSet::new();
    for grp in &config.groups {
        if let Some(cb) = &grp.notification {
            notifications.insert(cb.as_str());
        }
    }
    let mut notif_decls = String::new();
    if !notifications.is_empty() {
        notif_decls.push_str(&c_layout::section("ADC", "Adc", "CODE", true));
        for cb in notifications {
            notif_decls.push_str(&format!("extern ADC_SEC_CODE void {cb}(void);\n"));
        }
        notif_decls.push_str(&c_layout::section("ADC", "Adc", "CODE", false));
    }

    let mut channel_arrays = String::new();
    let mut group_rows = Vec::new();
    for (idx, grp) in config.groups.iter().enumerate() {
        let ch_items: Vec<c_layout::Item> = grp
            .channel_ids
            .iter()
            .map(|id| c_layout::Item::Value(format!("{id}u")))
            .collect();
        channel_arrays.push_str(&c_layout::initializer(
            &format!(
                "static const ADC_SEC_CONFIG_DATA Adc_ChannelType adc_group_{idx}_channels[{}u]",
                grp.channel_ids.len()
            ),
            "",
            &ch_items,
        ));
        channel_arrays.push('\n');
        let handle = symbolic_names::name("Adc", "AdcGroup", &grp.path);
        let conv_mode = if grp.continuous {
            "ADC_CONV_MODE_CONTINUOUS"
        } else {
            "ADC_CONV_MODE_ONESHOT"
        };
        let access_mode = if grp.streaming {
            "ADC_ACCESS_MODE_STREAMING"
        } else {
            "ADC_ACCESS_MODE_SINGLE"
        };
        let buf_mode = if grp.circular {
            "ADC_STREAM_BUFFER_CIRCULAR"
        } else {
            "ADC_STREAM_BUFFER_LINEAR"
        };
        let notif = grp
            .notification
            .as_deref()
            .map(|cb| format!("&{cb}"))
            .unwrap_or_else(|| "NULL_PTR".into());
        group_rows.push(c_layout::Item::Row(vec![
            handle,
            format!("adc_group_{idx}_channels"),
            format!("{}u", grp.channel_ids.len()),
            conv_mode.into(),
            access_mode.into(),
            "ADC_TRIGG_SRC_SW".into(),
            buf_mode.into(),
            format!("{}u", grp.stream_num_samples),
            notif,
        ]));
    }
    let groups_table = c_layout::labeled_initializer(
        "static const ADC_SEC_CONFIG_DATA Adc_GroupConfigType adc_cfg_groups[ADC_GROUP_COUNT]",
        "",
        &group_rows,
        &[
            "group_id",
            "channels",
            "channel_count",
            "conv_mode",
            "access_mode",
            "trigg_src",
            "stream_buffer_mode",
            "stream_num_samples",
            "notification",
        ],
    );

    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let source = format!(
        r#"/** @file Selected Adc channel-group configuration tables. */
{includes}#include "Adc_Cfg.h"
{versions}{checks}{private_data}{notif_decls}{config_start}{channel_arrays}{groups_table}
{config_stop}{public_data}{config_start}const ADC_SEC_CONFIG_DATA Adc_ConfigType Adc_Config = {{
    .groups = adc_cfg_groups,
    .group_count = ADC_GROUP_COUNT,
    .dev_error_detect = {det},
    .deinit_api = {deinit},
    .enable_start_stop_group_api = {start_stop},
    .read_group_api = {read_grp},
    .grp_notif_capability = {notif_cap},
    .version_info_api = {ver},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Adc_PBcfg.c", "Adc_Cfg.h", "ADC")
            + &c_layout::release_check("Adc_PBcfg.c", "Adc_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("ADC", "Adc", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("ADC", "Adc", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
        deinit = bool_lit(config.deinit_api),
        start_stop = bool_lit(config.enable_start_stop_group_api),
        read_grp = bool_lit(config.read_group_api),
        notif_cap = bool_lit(config.grp_notif_capability),
        ver = bool_lit(config.version_info_api),
    );
    outputs.emit(ECU, "src/Adc_PBcfg.c", source)
}
