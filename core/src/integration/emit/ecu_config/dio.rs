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
    for grp in &config.channel_groups {
        let sym = symbolic_names::name("Dio", "DioChannelGroup", &grp.path);
        macros.push_str(&format!(
            "/* cppcheck-suppress misra-c2012-2.5 ; MR12 RULE 2.5 VIOLATION: TPS_ECUC_02108 symbolic channel group handle. */\n#define {sym} (&Dio_ChannelGroup_{ident}) /**< Generated Dio channel group pointer. */\n",
            ident = grp.identification
        ));
        group_decls.push_str(&format!(
            "/** Configured Dio channel group {ident}. */\nextern const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ChannelGroupType Dio_ChannelGroup_{ident};\n",
            ident = grp.identification
        ));
    }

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
    let mut port_rows = String::new();
    for p in &config.ports {
        let sym = symbolic_names::name("Dio", "DioPort", &p.path);
        port_rows.push_str(&format!("    {{ {sym} }},\n"));
    }

    let mut ch_array = String::new();
    let ch_ptr = if config.channels.is_empty() {
        "NULL_PTR"
    } else {
        let mut rows = String::new();
        for ch in &config.channels {
            let ch_sym = symbolic_names::name("Dio", "DioChannel", &ch.path);
            rows.push_str(&format!(
                "    {{ {ch_sym}, {}u, {}u }},\n",
                ch.port_id, ch.bit_position
            ));
        }
        ch_array = format!(
            "static const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ChannelConfigType dio_channels[DIO_CHANNEL_COUNT] = {{\n{rows}}};\n"
        );
        "dio_channels"
    };

    let mut group_defs = String::new();
    for grp in &config.channel_groups {
        group_defs.push_str(&format!(
            "const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ChannelGroupType Dio_ChannelGroup_{ident} = {{ 0x{mask:08X}u, {offset}u, {port}u }};\n",
            ident = grp.identification,
            mask = grp.mask,
            offset = grp.offset,
            port = grp.port_id,
        ));
    }

    let source = format!(
        r#"/** @file Selected Dio port, channel, and channel-group configuration tables. */
{includes}#include "Dio_Cfg.h"
{versions}{checks}{private_data}{config_start}static const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_PortConfigType dio_ports[DIO_PORT_COUNT] = {{
{port_rows}}};
{ch_array}{config_stop}{public_data}{config_start}{group_defs}const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ConfigType Dio_Config = {{
    dio_ports,
    DIO_PORT_COUNT,
    {ch_ptr},
    DIO_CHANNEL_COUNT,
    {det},
    {flip},
    {ver}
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
