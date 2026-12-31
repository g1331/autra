//! Emit the validated Dio configuration header and pre-compile port/channel tables.
use super::super::outputs::{self, ECU};
use super::super::{PlanDiagnostic, c_layout, symbolic_names};
use crate::integration::inspect::dio::DioContract;

pub(super) fn emit(
    config: &DioContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let std_switch = |enabled: bool| if enabled { "STD_ON" } else { "STD_OFF" };
    let mut macros = c_layout::banner("Public Macros");
    for (name, value, ecuc) in [
        (
            "DIO_DEV_ERROR_DETECT",
            std_switch(config.dev_error_detect),
            "ECUC_Dio_00142: DioDevErrorDetect.",
        ),
        (
            "DIO_FLIP_CHANNEL_API",
            std_switch(config.flip_channel_api),
            "ECUC_Dio_00153: DioFlipChannelApi.",
        ),
        (
            "DIO_VERSION_INFO_API",
            std_switch(config.version_info_api),
            "ECUC_Dio_00143: DioVersionInfoApi.",
        ),
        (
            "DIO_PORT_COUNT",
            &format!("{}u", config.ports.len()),
            "Number of configured Dio ports.",
        ),
        (
            "DIO_CHANNEL_COUNT",
            &format!("{}u", config.channels.len()),
            "Number of configured Dio channels.",
        ),
    ] {
        macros.push_str(&format!("#define {name} {value} /**< {ecuc} */\n"));
    }

    let mut handles: Vec<(String, String)> = config
        .ports
        .iter()
        .map(|p| {
            (
                symbolic_names::name("Dio", "DioPort", &p.path),
                format!("{}u", p.id),
            )
        })
        .collect();
    handles.extend(config.channels.iter().map(|c| {
        (
            symbolic_names::name("Dio", "DioChannel", &c.path),
            format!("{}u", c.id),
        )
    }));
    macros.push_str(&c_layout::required_defines(
        &handles,
        "Generated Dio symbolic handle.",
        "TPS_ECUC_02108",
    ));

    let mut group_decls = String::new();
    let mut group_handles = Vec::new();
    for grp in &config.channel_groups {
        group_handles.push((
            symbolic_names::name("Dio", "DioChannelGroup", &grp.path),
            format!("(&Dio_ChannelGroup_{})", grp.identification),
        ));
        group_decls.push_str(&format!(
            "/** Configured Dio channel group {ident}. */\nextern const DIO_SEC_CONFIG_DATA Dio_ChannelGroupType Dio_ChannelGroup_{ident};\n",
            ident = grp.identification
        ));
    }

    macros.push_str(&c_layout::required_defines(
        &group_handles,
        "Generated Dio channel group pointer.",
        "TPS_ECUC_02108",
    ));

    let header_body = format!(
        r#"{includes}#include "Dio.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{data}{config_start}{group_decls}{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Dio_Cfg.h", "Dio.h", "DIO")
            + &c_layout::release_check("Dio_Cfg.h", "Dio_MemMap.h", "MEMMAP"),
        data = if group_decls.is_empty() {
            String::new()
        } else {
            c_layout::banner("Public Data")
        },
        config_start = if group_decls.is_empty() {
            String::new()
        } else {
            c_layout::section("DIO", "Dio", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true)
        },
        config_stop = if group_decls.is_empty() {
            String::new()
        } else {
            c_layout::section("DIO", "Dio", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false)
        },
    );
    outputs.emit(
        ECU,
        "include/Dio_Cfg.h",
        format!(
            "/** @file Generated Dio pre-compile configuration and port/channel handles. */\n{}",
            c_layout::header("DIO_CFG_H", &header_body)
        ),
    )?;

    let bool_lit = |v: bool| if v { "TRUE" } else { "FALSE" };
    let port_rows: Vec<c_layout::Item> = config
        .ports
        .iter()
        .map(|p| c_layout::Item::Row(vec![symbolic_names::name("Dio", "DioPort", &p.path)]))
        .collect();
    let ports_table = c_layout::labeled_initializer(
        "static const DIO_SEC_CONFIG_DATA Dio_PortConfigType dio_ports[DIO_PORT_COUNT]",
        "",
        &port_rows,
        &["port_id"],
    );

    let mut ch_array = String::new();
    let ch_ptr = if config.channels.is_empty() {
        "NULL_PTR"
    } else {
        let rows: Vec<c_layout::Item> = config
            .channels
            .iter()
            .map(|ch| {
                c_layout::Item::Row(vec![
                    symbolic_names::name("Dio", "DioChannel", &ch.path),
                    format!("{}u", ch.port_id),
                    format!("{}u", ch.bit_position),
                ])
            })
            .collect();
        ch_array = format!(
            "{}\n",
            c_layout::labeled_initializer(
                "static const DIO_SEC_CONFIG_DATA Dio_ChannelConfigType dio_channels[DIO_CHANNEL_COUNT]",
                "",
                &rows,
                &["channel_id", "port_id", "bit_position"],
            )
        );
        "dio_channels"
    };

    let mut group_defs = String::new();
    for grp in &config.channel_groups {
        group_defs.push_str(&c_layout::labeled_initializer(
            &format!(
                "const DIO_SEC_CONFIG_DATA Dio_ChannelGroupType Dio_ChannelGroup_{}",
                grp.identification
            ),
            "",
            &[
                c_layout::Item::Value(format!("0x{:08X}u", grp.mask)),
                c_layout::Item::Value(format!("{}u", grp.offset)),
                c_layout::Item::Value(format!("{}u", grp.port_id)),
            ],
            &["mask", "offset", "port"],
        ));
        group_defs.push('\n');
    }

    let source = format!(
        r#"/** @file Selected Dio port, channel, and channel-group configuration tables. */
{includes}#include "Dio_Cfg.h"
{versions}{checks}{private_data}{config_start}{ports_table}
{ch_array}{config_stop}{public_data}{config_start}{group_defs}const DIO_SEC_CONFIG_DATA Dio_ConfigType Dio_Config = {{
    .ports = dio_ports,
    .port_count = DIO_PORT_COUNT,
    .channels = {ch_ptr},
    .channel_count = DIO_CHANNEL_COUNT,
    .dev_error_detect = {det},
    .flip_channel_api = {flip},
    .version_info_api = {ver},
}};
{config_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Dio_PBcfg.c", "Dio_Cfg.h", "DIO")
            + &c_layout::release_check("Dio_PBcfg.c", "Dio_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        config_start = c_layout::section("DIO", "Dio", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        config_stop = c_layout::section("DIO", "Dio", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        det = bool_lit(config.dev_error_detect),
        flip = bool_lit(config.flip_channel_api),
        ver = bool_lit(config.version_info_api),
    );
    outputs.emit(ECU, "src/Dio_PBcfg.c", source)
}
