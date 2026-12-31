use super::super::c_layout::Item;
use super::super::{PlanDiagnostic, c_layout};

#[derive(Default)]
pub(super) struct RuntimeConfigSource {
    pub includes: String,
    pub scheduler_includes: String,
    pub versions: String,
    pub private_data: String,
    pub public_data: String,
    pub private_functions: String,
    pub public_functions: String,
}

impl RuntimeConfigSource {
    pub fn render(self) -> String {
        let mut output = String::from(
            "/** @file Immutable communication configuration and single-owner stack dispatch. */\n#define RTE_CORE\n",
        );
        for (title, body) in [
            (
                "Includes",
                self.includes
                    + "#include \"Det.h\"\n#include \"Det_Externals.h\"\n"
                    + &self.scheduler_includes,
            ),
            ("Version Checks", self.versions),
            ("Private Data", self.private_data),
            ("Public Data", self.public_data),
            ("Private Functions", self.private_functions),
            ("Public Functions & Callbacks", self.public_functions),
        ] {
            c_layout::append_banner(&mut output, title, &body);
        }
        output
    }
}

/// Declare mapped callbacks before the configuration tables that take their addresses.
pub(super) fn config_callbacks(output: &mut String, scope: &str, declarations: &str) {
    let prefix = format!("RTE_{scope}");
    output.push_str(&c_layout::section(&prefix, "Rte", "CODE", true));
    output.push_str(declarations);
    output.push_str(&c_layout::section(&prefix, "Rte", "CODE", false));
}

pub(super) const COM_PDU_MEMBERS: &[&str] = &[
    "pdu",
    "receive",
    "length",
    "unused_byte",
    "first_signal",
    "signal_count",
    "deferred_depth",
    "first_ticks",
];

pub(super) const COM_CONFIG_MEMBERS: &[&str] = &[
    "pdus",
    "pdu_count",
    "signals",
    "signal_count",
    "receive_group",
    "receive_notification",
    "timeout_notification",
    "transmit",
    "tx_rejection",
    "groups",
    "group_count",
    "policies",
    "transfers",
];

/// Writes one constant in its module's pre-build configuration data section.
pub(super) fn config_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, false);
}

/// Init-only configuration objects keep their required file-scope mapping.
pub(super) fn init_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, true);
}

fn config_data_with_reason(
    output: &mut String,
    scope: &str,
    declaration: &str,
    items: &[Item],
    init_only: bool,
) {
    // Members in C declaration order for each configuration table.
    let labels: &[&str] = match declaration
        .strip_prefix("static ")
        .unwrap_or(declaration)
        .split_whitespace()
        .nth(1)
    {
        Some("BswM_ConfigType") => &["channels", "channel_count", "action", "action_failed"],
        Some("CanIf_ConfigType") => &[
            "receive",
            "receive_count",
            "transmit",
            "transmit_count",
            "controller_mode",
            "bus_off",
            "controllers",
            "controller_count",
            "buffer_routes",
            "buffer_route_count",
            "filters",
            "filter_count",
            "transceivers",
            "transceiver_count",
        ],
        Some("CanNm_ConfigType") => &[
            "channels",
            "channel_count",
            "receive",
            "receive_count",
            "passive",
        ],
        Some("CanSM_ConfigType") => &[
            "networks",
            "network_count",
            "controllers",
            "retry_ticks",
            "retry_max",
        ],
        Some("CanTp_ConfigType") => &["connections", "connection_count"],
        Some("Can_ConfigType") => &[
            "sink",
            "nominal_bitrate",
            "data_bitrate",
            "brs",
            "fd_padding",
            "controllers",
            "controller_count",
            "hardware",
            "hardware_count",
        ],
        Some("ComM_ConfigType") => &[
            "channels",
            "channel_count",
            "users",
            "user_count",
            "request",
            "current",
            "nm",
        ],
        Some("ComM_NmFunctionsType") => &["start", "request", "release"],
        Some("Com_ProtectionType") => &[
            "profile",
            "crc_byte",
            "counter_bit",
            "delta",
            "data_id",
            "ids",
        ],
        Some("Dcm_ConfigType") => &[
            "connections",
            "connection_count",
            "did",
            "read",
            "p2_ticks",
            "p2_ms",
            "p2_star_ms",
            "s3_ticks",
            "buffer_length",
            "authentication_mode",
            "max_did_to_read",
            "uds",
        ],
        Some("Dcm_ControlConfigType") => &[
            "rules",
            "count",
            "boot",
            "after",
            "connection",
            "tester",
            "subnets",
            "switch_mode",
            "notify",
            "reset",
            "store",
            "load",
        ],
        Some("Dcm_UdsConfigType") => &[
            "services",
            "service_count",
            "reads",
            "read_count",
            "writes",
            "write_count",
            "security",
            "security_count",
            "routines",
            "routine_count",
            "dem_client",
            "p2_star_ticks",
            "control",
        ],
        Some("Det_ConfigType") => &[
            "error_hooks",
            "error_hook_count",
            "runtime_callouts",
            "runtime_callout_count",
        ],
        Some("EcuPolicyConfig") => &["tx_confirmation", "can_config", "ingress"],
        Some("Ecu_HostBusSM_ConfigType") => &["channels", "channel_count"],
        Some("LSduR_PBConfigType") => &[
            "id",
            "receive",
            "receive_count",
            "transmit",
            "transmit_count",
        ],
        Some("Nm_ConfigType") => &["channels", "channel_count", "kernel_partition", "transport"],
        Some("OsekNm_ConfigType") => &[
            "channels",
            "channel_count",
            "receive",
            "receive_count",
            "passive",
        ],
        Some("PduR_PBConfigType") => &[
            "id",
            "receive",
            "receive_count",
            "transmit",
            "transmit_count",
            "transport",
            "transport_count",
        ],

        Some("CanIf_TransceiverType") => &["channel", "set_mode", "get_mode", "indicate"],
        Some("CanSM_TransceiverType") => &["id", "set_mode"],
        Some("CanIf_ControllerConfigType") => &["controller", "driver_controller"],
        Some("CanIf_RxFilterType") => &["pdu", "kind", "limit"],
        Some("CanIf_RxPduConfigType") => &[
            "can_id",
            "pdu",
            "minimum_length",
            "accepts_fd",
            "controller",
            "hoh",
            "frame_offset",
            "frame_length",
            "upper_layer",
        ],
        Some("CanIf_TxBufferRouteType") => &["pdu", "first", "count"],
        Some("CanIf_TxPduConfigType") => &[
            "can_id",
            "pdu",
            "maximum_length",
            "controller",
            "hoh",
            "frame_offset",
            "frame_length",
        ],
        Some("CanNm_ChannelConfigType") => &[
            "network",
            "transmit",
            "confirmation",
            "length",
            "node_id",
            "nid",
            "cbv",
            "node_detection",
            "cycle",
            "offset",
            "repeat",
            "timeout",
            "wait_sleep",
            "user_offset",
            "user_length",
            "immediate",
            "fast_cycle",
            "reduced",
            "restart",
            "active_bit",
            "immediate_confirmation",
            "remote",
            "coordinator",
            "synchronize",
            "wake_byte",
            "wake_mask",
            "filter_wake",
            "wake_node",
            "pn_length",
            "keep_awake",
            "multiple",
            "message_timeout",
            "com_user",
            "user_pdu",
        ],
        Some("CanNm_RxPduType") => &["pdu", "network"],
        Some("CanSM_NetworkType") => &[
            "network",
            "first",
            "count",
            "l2_threshold",
            "l1_time",
            "l2_time",
            "tx_ensured_time",
            "bus_off_event",
            "report",
            "timeout_event",
            "polling",
            "delay",
            "transceiver",
        ],
        Some("CanTp_ConnectionConfigType") => &[
            "receive",
            "transmit",
            "lower_receive",
            "lower_transmit",
            "maximum_length",
            "n_as",
            "n_ar",
            "n_br",
            "n_bs",
            "n_cr",
            "n_cs",
            "main_period_ms",
            "wait_frame_max",
            "padding",
            "upper_receive",
            "upper_transmit",
            "tx_dl",
            "rx_max_dl",
            "rx_block_size",
            "functional_rx",
            "cancel_tx",
        ],
        Some("Can_BaudrateType") => &["id", "bitrate"],
        Some("Can_ControllerConfigType") => &[
            "controller",
            "can_if",
            "nominal_bitrate",
            "data_bitrate",
            "brs",
            "rates",
            "rate_count",
        ],
        Some("Can_HohConfigType") => &["handle", "controller", "format", "receive", "fd_padding"],
        Some("ComM_ChannelConfigType") => &[
            "channel",
            "minimum_full_ticks",
            "dcm_no",
            "dcm_silent",
            "dcm_full",
            "nm",
        ],
        Some("ComM_UserModeConfigType") => &["user", "channels", "channel_count", "notify"],
        Some("Com_PolicyType") => &[
            "period",
            "delay",
            "repetition",
            "direct",
            "count",
            "tx",
            "rx",
            "protection",
            "deadline",
        ],
        Some("Com_SignalConfigType") => &[
            "signal_id",
            "type",
            "start_bit",
            "bit_length",
            "big_endian",
            "initial_value",
            "timeout_ticks",
            "callback_handle",
            "array_initial",
            "notification_depth",
        ],
        Some("Com_SignalGroupConfigType") => &["id", "first_signal", "signal_count"],
        Some("Com_TransferType") => &["triggered", "ack"],
        Some("Dcm_ConnectionConfigType") => &[
            "receive",
            "transmit",
            "channel",
            "router_transmit",
            "functional_receives",
            "functional_receive_count",
        ],
        Some("Dcm_ReadDidConfigType") => &["id", "length", "read"],
        Some("Dcm_RoutineConfigType") => &["id", "actions"],
        Some("Dcm_SecurityConfigType") => &[
            "level",
            "seed_length",
            "key_length",
            "max_attempts",
            "delay_ticks",
            "reset_attempts",
            "seed",
            "compare",
        ],
        Some("Dcm_ServiceConfigType") => &["sid", "access", "subfunctions"],
        Some("Dcm_SubAccessType") => &["sid", "sub", "access"],
        Some("Dcm_WriteDidConfigType") => &["id", "length", "access", "write"],
        Some("Ecu_HostBusSM_ChannelConfigType") => &["channel", "controller"],
        Some("LSduR_RxRouteType") => &["lower", "upper", "indication"],
        Some("LSduR_TxRouteType") => &["module", "upper", "lower", "confirmation", "trigger"],
        Some("Nm_ChannelConfigType") => {
            &["network", "bus", "partition", "passive", "filter", "reset"]
        }
        Some("OsekNm_ChannelConfigType") => &[
            "network",
            "transmit",
            "confirmation",
            "node_id",
            "base_id",
            "id_mask",
            "max_node_offset",
            "extended",
            "t_typ",
            "t_max",
            "t_error",
            "t_wait_bus_sleep",
            "rx_limit",
            "tx_limit",
            "user_data_init",
        ],
        Some("OsekNm_RxPduType") => &["pdu", "network"],
        Some("PduR_CancelRouteType") => &["upper", "lower", "cancel"],
        Some("PduR_RxRouteType") => &["lower", "destination", "indication", "forward", "maximum"],
        Some("PduR_TpRouteType") => &[
            "lower_rx",
            "upper_rx",
            "lower_tx",
            "upper_tx",
            "start",
            "copy_rx",
            "receive",
            "copy_tx",
            "confirmation",
            "receive_only",
        ],
        Some("PduR_TxRouteType") => &[
            "module",
            "upper",
            "lower_module",
            "lower",
            "transmit",
            "confirmation",
            "trigger",
        ],
        _ => &[],
    };
    labeled_config_data(output, scope, declaration, items, labels, init_only);
}

pub(super) fn labeled_config_data(
    output: &mut String,
    scope: &str,
    declaration: &str,
    items: &[Item],
    labels: &[&str],
    init_only: bool,
) {
    let attribute = format!("RTE_{scope}_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED");
    let definition = if labels.is_empty() {
        c_layout::initializer(declaration, &attribute, items)
    } else {
        c_layout::labeled_initializer(declaration, &attribute, items, labels)
    };
    let stop = c_layout::section(
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        false,
    );
    c_layout::begin_section(
        output,
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
    );
    if init_only {
        output.push_str(
            "/* MR12 RULE 8.9 VIOLATION: retained Init configuration keeps its own mapped section.\n \
             * SWS_MemMap_00023 forbids including mapping headers inside the function body. */\n",
        );
    }
    output.push_str(&definition);
    output.push('\n');
    output.push_str(&stop);
}

#[cfg(test)]
#[test]
fn configuration_sections_merge_only_adjacent_objects_of_the_same_scope() {
    let mut source = String::new();
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 first[]",
        &[Item::Value("1u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 second[]",
        &[Item::Value("2u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        1,
        "adjacent CanIf objects need one section"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 1);
    assert!(source.find("first[]").unwrap() < source.find("second[]").unwrap());
    assert!(source.contains("{1u}") && source.contains("{2u}"));
    source.push_str("#if SELECTED\n#endif\n");
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 third[]",
        &[Item::Value("3u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        2,
        "preprocessor content must separate sections"
    );
    config_data(
        &mut source,
        "PduR",
        "static const uint8 fourth[]",
        &[Item::Value("4u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 fifth[]",
        &[Item::Value("5u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        3,
        "different scopes must separate sections"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 3);
    assert_eq!(source.matches("#define RTE_PduR_START_SEC_").count(), 1);
    assert_eq!(source.matches("#define RTE_PduR_STOP_SEC_").count(), 1);
}

/// The items of a comma-separated list of plain values.
pub(super) fn values(list: &str) -> Vec<Item> {
    list.split(", ")
        .map(|value| Item::Value(value.into()))
        .collect()
}

/// A table row of plain values.
pub(super) fn row(list: &str) -> Item {
    Item::Row(list.split(", ").map(str::to_owned).collect())
}

/// Whole periods of `period_ms` in `value_ms`; a zero period cannot be
/// scheduled and is reported at the object that defines it.
pub(super) fn periods(
    value_ms: u32,
    period_ms: u32,
    object: &str,
) -> Result<u32, Vec<PlanDiagnostic>> {
    value_ms
        .checked_div(period_ms)
        .ok_or_else(|| PlanDiagnostic::plan_premise(object))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_zero_period_is_a_located_plan_premise() {
        assert_eq!(super::periods(1500, 10, "/Os/Counter").unwrap(), 150);
        let zero = super::periods(1500, 0, "/Os/Counter").unwrap_err();
        assert_eq!(zero[0].code, "PLAN_PREMISE");
        assert_eq!(zero[0].object.as_deref(), Some("/Os/Counter"));
    }
}
