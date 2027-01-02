use super::super::c_layout::Item;
use super::super::outputs::ECU;
use super::super::symbolic_names::name;
use super::super::{
    PlanDescription, PlanDiagnostic, c_layout, can_runtime, com, composition, outputs, short_name,
    signals, symbolic_names,
};
use super::configuration_data::{
    COM_CONFIG_MEMBERS, COM_PDU_MEMBERS, RuntimeConfigSource, config_callbacks, config_data,
    labeled_config_data, periods, row, values,
};
use super::headers::header;
use crate::integration::inspect::cdd::Filter;

fn configured_reference<'a>(
    description: &'a PlanDescription,
    path: &str,
    name: &str,
) -> Result<&'a str, Vec<PlanDiagnostic>> {
    description
        .configuration
        .iter()
        .find(|record| record.path == path)
        .and_then(|record| {
            record
                .references
                .iter()
                .find(|(id, _)| short_name(id) == name)
        })
        .and_then(|(_, targets)| targets.first())
        .map(String::as_str)
        .ok_or_else(|| PlanDiagnostic::plan_premise(path))
}

pub(super) fn can_if_route(
    description: &PlanDescription,
    pdu: &str,
    receive: bool,
) -> Result<(String, String), Vec<PlanDiagnostic>> {
    let (handle, controller_ref, object_ref) = if receive {
        (
            configured_reference(description, pdu, "CanIfRxPduHrhIdRef")?,
            "CanIfHrhCanCtrlIdRef",
            "CanIfHrhIdSymRef",
        )
    } else {
        let buffer = configured_reference(description, pdu, "CanIfTxPduBufferRef")?;
        (
            configured_reference(description, buffer, "CanIfBufferHthRef")?,
            "CanIfHthCanCtrlIdRef",
            "CanIfHthIdSymRef",
        )
    };
    Ok((
        name(
            "CanIf",
            "CanIfCtrlCfg",
            configured_reference(description, handle, controller_ref)?,
        ),
        name(
            "Can",
            "CanHardwareObject",
            configured_reference(description, handle, object_ref)?,
        ),
    ))
}

pub(super) struct RoutingTables {
    can_if_configuration: String,
    ls_configuration: String,
    pub(super) pd_configuration: String,
    com_private_data: String,
    com_public_data: String,
    pub(super) receive: Vec<Item>,
    pub(super) transmit: Vec<Item>,
    pub(super) ls_rx: Vec<Item>,
    pub(super) ls_tx: Vec<Item>,
    pub(super) pd_rx: Vec<Item>,
    pub(super) pd_tx: Vec<Item>,
    pub(super) tp_routes: Vec<Item>,
    pub(super) rx_filters: Vec<Item>,
}

pub(super) fn init_runtime_config_and_can(
    description: &PlanDescription,
    composition: &composition::CompositionContract,
    communication: &can_runtime::CommunicationRuntimeContract,
) -> RuntimeConfigSource {
    let mut config = RuntimeConfigSource {
        includes: r#"#include "Ecu_TargetConfig.h"
#include "Ecu_Target.h"
#include "Ecu_Config.h"
#include "Can_Host.h"
#include "Can_Cfg.h"
#include "Ecu_ProfileConfig.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "PduR_Cfg.h"
#include "LSduR_Cfg.h"
#include "CanTp.h"
#include "Com.h"
#include "Ecu_ComRejection.h"
#include "Com_Internal.h"
#include "Com_Cfg.h"
#include "Rte_Cfg.h"
#include "ComM_Cfg.h"
#include "CanTp_Cfg.h"
#include "Dcm_Cfg.h"
#include "ComM.h"
#include "ComM_BswM.h"
#include "ComM_Internal.h"
#include "BswM.h"
#include "BswM_ComM.h"
#include "Ecu_HostBusSM.h"
#include "Dcm.h"
#include "Dcm_ComM.h"
#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "LSduR.h"
#include "LSduR_PduR.h"
#include "Rte_Main.h"
#include "Rte_Com.h"
"#
        .into(),
        scheduler_includes: r#"#include "SchM_Can.h"
#include "SchM_CanTp.h"
#include "SchM_Com.h"
#include "SchM_ComM.h"
#include "SchM_Dcm.h"
"#
        .into(),
        ..RuntimeConfigSource::default()
    };
    for (header, prefix) in [
        ("Can_Cfg.h", "CAN"),
        ("CanIf.h", "CANIF"),
        ("CanIf_Cfg.h", "CANIF"),
        ("PduR_Cfg.h", "PDUR"),
        ("LSduR_Cfg.h", "LSDUR"),
        ("Det.h", "DET"),
        ("Det_Externals.h", "DET"),
        ("CanTp.h", "CANTP"),
        ("Com.h", "COM"),
        ("Com_Internal.h", "COM"),
        ("Com_Cfg.h", "COM"),
        ("ComM_Cfg.h", "COMM"),
        ("CanTp_Cfg.h", "CANTP"),
        ("Dcm_Cfg.h", "DCM"),
        ("ComM.h", "COMM"),
        ("ComM_BswM.h", "COMM"),
        ("ComM_Internal.h", "COMM"),
        ("BswM.h", "BSWM"),
        ("BswM_ComM.h", "BSWM"),
        ("Dcm.h", "DCM"),
        ("Dcm_ComM.h", "DCM"),
        ("PduR.h", "PDUR"),
        ("PduR_Com.h", "PDUR"),
        ("PduR_CanIf.h", "PDUR"),
        ("LSduR.h", "LSDUR"),
        ("LSduR_PduR.h", "LSDUR"),
        ("Rte_Cfg.h", "RTE"),
        ("Rte_Main.h", "RTE"),
        ("Rte_Com.h", "RTE"),
        ("SchM_Can.h", "RTE"),
        ("SchM_CanTp.h", "RTE"),
        ("SchM_Com.h", "RTE"),
        ("SchM_ComM.h", "RTE"),
        ("SchM_Dcm.h", "RTE"),
    ] {
        config.versions.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            header,
            prefix,
        ));
    }
    if description.has_transport() {
        config.includes.push_str(
            r#"#include "PduR_CanTp.h"
#include "LSduR_CanTp.h"
"#,
        );
        config.versions.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "PduR_CanTp.h",
            "PDUR",
        ));
        config.versions.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "LSduR_CanTp.h",
            "LSDUR",
        ));
    }
    for component in composition.component_types() {
        config.includes.push_str(&format!(
            "#include \"{}\"\n",
            component.header.trim_start_matches("include/")
        ));
    }
    if description
        .mode_runtime
        .as_ref()
        .is_some_and(|mode| mode.channels.iter().any(|channel| channel.is_cdd()))
    {
        config_callbacks(
            &mut config.private_data,
            "Ecu",
            "static RTE_Ecu_SEC_CODE Std_ReturnType Ecu_BswMAction(NetworkHandleType channel, ComM_ModeType requested);\n",
        );
    }
    let mut baudrates = Vec::new();

    let controllers = communication
        .channels
        .iter()
        .map(|channel| {
            let start = baudrates.len();
            for (_, id, speed) in description
                .mode_runtime
                .iter()
                .flat_map(|mode| &mode.network.can_sm)
                .flat_map(|n| &n.rates)
                .filter(|(path, _, _)| path == &channel.controller)
            {
                baudrates.push(row(&format!("{id}u, {speed}u")));
            }
            let count = baudrates.len() - start;
            let table = if count == 0 {
                "NULL_PTR".to_owned()
            } else {
                format!("&can_baudrates[{start}u]")
            };
            row(&format!(
                "{}, {}, {}u, {}u, {}, {table}, {count}u",
                name("Can", "CanController", &channel.controller),
                name("CanIf", "CanIfCtrlCfg", &channel.can_if_controller),
                channel.nominal_bitrate,
                channel.data_bitrate.unwrap_or(0),
                if channel.brs { "TRUE" } else { "FALSE" },
            ))
        })
        .collect::<Vec<_>>();
    if !baudrates.is_empty() {
        config_data(
            &mut config.private_data,
            "Can",
            "static const Can_BaudrateType can_baudrates[]",
            &baudrates,
        );
    }
    config_data(
        &mut config.private_data,
        "Can",
        "static const Can_ControllerConfigType can_controllers[]",
        &controllers,
    );
    let hardware = communication
        .hardware
        .iter()
        .map(|hoh| {
            row(&format!(
                "{}, {}, CAN_HOH_ID_{}, {}, {}u",
                name("Can", "CanHardwareObject", &hoh.path),
                name("Can", "CanController", &hoh.controller),
                hoh.id_type,
                if hoh.receive { "TRUE" } else { "FALSE" },
                hoh.fd_padding,
            ))
        })
        .collect::<Vec<_>>();
    config_data(
        &mut config.private_data,
        "Can",
        "static const Can_HohConfigType can_hardware[]",
        &hardware,
    );
    config_data(
        &mut config.private_data,
        "Can",
        "static const Can_ConfigType ecu_can_driver",
        &values(&format!(
            "NULL_PTR, 0u, 0u, FALSE, 0u, can_controllers, {}u, can_hardware, {}u",
            controllers.len(),
            hardware.len(),
        )),
    );
    config_data(
        &mut config.public_data,
        "Ecu",
        "const EcuPolicyConfig Ecu_Policy",
        &values("ECU_TX_QUEUED, &ecu_can_driver, &Can_HostInjectChannel"),
    );
    config
}

pub(super) fn build_signal_and_gateway_routes(
    description: &PlanDescription,
    com: &com::ComRuntimeContract,
    delivery_mode: crate::arxml::DeliveryMode,
    config: &mut RuntimeConfigSource,
) -> Result<RoutingTables, Vec<PlanDiagnostic>> {
    let mut routing_headers = String::from(
        r#"#include "Com_Cfg.h"
#include "CanIf_Cfg.h"
"#,
    );
    if description.has_transport() {
        routing_headers.push_str("#include \"CanTp_Cfg.h\"\n");
    }
    if description.diagnostic_transport.is_some() {
        routing_headers.push_str("#include \"Dcm_Cfg.h\"\n");
    }
    routing_headers.push_str("#include \"Com.h\"\n");
    if description.diagnostic_transport.is_some() {
        routing_headers.push_str("#include \"Dcm.h\"\n");
    }
    if description.has_transport() {
        routing_headers.push_str("#include \"CanTp.h\"\n");
    }
    routing_headers.push_str(
        r#"#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "LSduR.h"
#include "LSduR_PduR.h"
"#,
    );
    let mut pd_configuration = format!(
        r#"/** @file Source-derived selected PduR configuration. */
#define RTE_CORE
{includes}#include "PduR_Cfg.h"
#include "LSduR_Cfg.h"
{routing_headers}"#,
        includes = c_layout::banner("Includes"),
    );
    if description.xcp.is_some() {
        pd_configuration.push_str("#include \"Xcp_CanIf.h\"\n");
    }
    let mut ls_configuration = format!(
        r#"/** @file Source-derived selected LSduR configuration. */
#define RTE_CORE
{includes}#include "LSduR_Cfg.h"
#include "PduR_Cfg.h"
{routing_headers}"#,
        includes = c_layout::banner("Includes"),
    );
    let mode = description.ecu_mode()?;
    if !mode.network.can_nm.is_empty()
        && mode
            .network
            .can_nm
            .iter()
            .any(|nm| nm.options.user.is_some())
    {
        pd_configuration.push_str("#include \"CanNm.h\"\n");
        pd_configuration.push_str(&c_layout::banner("Version Checks"));
        pd_configuration.push_str(&c_layout::release_check("PduR_PBcfg.c", "CanNm.h", "CANNM"));
    }
    if !mode.network.can_nm.is_empty() {
        ls_configuration.push_str("#include \"CanNm.h\"\n");
    }
    if !mode.network.osek_nm.is_empty() {
        ls_configuration.push_str("#include \"OsekNm.h\"\n");
    }
    if mode.network.has_nm() {
        ls_configuration.push_str(&c_layout::banner("Version Checks"));
        if !mode.network.can_nm.is_empty() {
            ls_configuration.push_str(&c_layout::release_check(
                "LSduR_PBcfg.c",
                "CanNm.h",
                "CANNM",
            ));
        }
        if !mode.network.osek_nm.is_empty() {
            ls_configuration.push_str(&c_layout::release_check(
                "LSduR_PBcfg.c",
                "OsekNm.h",
                "OSEKNM",
            ));
        }
    }
    let has_cdd = mode.channels.iter().any(|channel| channel.is_cdd());
    let mut can_if_configuration = format!(
        r#"/** @file Source-derived selected CanIf configuration. */
#define RTE_CORE
{includes}#include "CanIf_Cfg.h"
#include "Can_Cfg.h"
"#,
        includes = c_layout::banner("Includes"),
    );
    let has_trcv = description
        .cantrcv
        .iter()
        .flat_map(|cfg| &cfg.channels)
        .any(|ch| ch.can_if.is_some());
    if has_trcv {
        can_if_configuration.push_str("#include \"CanTrcv.h\"\n");
    }
    if !delivery_mode.is_config_only() && has_cdd {
        can_if_configuration.push_str("#include \"Ecu_HostBusSM.h\"\n");
    }
    if !mode.network.can_sm.is_empty() {
        can_if_configuration.push_str("#include \"CanSM_CanIf.h\"\n");
    }
    if !mode.network.osek_nm.is_empty() {
        can_if_configuration.push_str("#include \"OsekNm.h\"\n#include \"ComM_Cfg.h\"\n");
    }
    can_if_configuration.push_str(&c_layout::banner("Version Checks"));
    if has_trcv {
        can_if_configuration.push_str(&c_layout::external_mcal_release_check(
            "CanIf_PBcfg.c",
            "CanTrcv.h",
            "CANTRCV",
        ));
    }
    can_if_configuration.push_str(&c_layout::external_mcal_release_check(
        "CanIf_PBcfg.c",
        "Can_Cfg.h",
        "CAN",
    ));
    if !mode.network.osek_nm.is_empty() {
        can_if_configuration.push_str(&c_layout::release_check(
            "CanIf_PBcfg.c",
            "OsekNm.h",
            "OSEKNM",
        ));
        can_if_configuration.push_str(&c_layout::release_check(
            "CanIf_PBcfg.c",
            "ComM_Cfg.h",
            "COMM",
        ));
    }
    pd_configuration.push_str(&c_layout::banner("Version Checks"));
    if description.xcp.is_some() {
        pd_configuration.push_str(&c_layout::release_check(
            "PduR_PBcfg.c",
            "Xcp_CanIf.h",
            "XCP",
        ));
    }
    let mut pd_version_headers = vec![("Com_Cfg.h", "COM"), ("CanIf_Cfg.h", "CANIF")];
    if description.has_transport() {
        pd_version_headers.push(("CanTp_Cfg.h", "CANTP"));
    }
    if description.diagnostic_transport.is_some() {
        pd_version_headers.push(("Dcm_Cfg.h", "DCM"));
    }
    pd_version_headers.push(("LSduR_Cfg.h", "LSDUR"));
    pd_version_headers.push(("Com.h", "COM"));
    if description.diagnostic_transport.is_some() {
        pd_version_headers.push(("Dcm.h", "DCM"));
    }
    if description.has_transport() {
        pd_version_headers.push(("CanTp.h", "CANTP"));
    }
    pd_version_headers.push(("LSduR.h", "LSDUR"));
    pd_version_headers.push(("LSduR_PduR.h", "LSDUR"));
    for (header, prefix) in pd_version_headers {
        pd_configuration.push_str(&c_layout::release_check("PduR_PBcfg.c", header, prefix));
    }
    for source in [
        &mut can_if_configuration,
        &mut ls_configuration,
        &mut pd_configuration,
    ] {
        source.push_str(&c_layout::banner("Private Data"));
    }
    let mut receive = Vec::new();
    let mut transmit = Vec::new();
    let mut ls_rx = Vec::new();
    let mut ls_tx = Vec::new();
    let mut pd_rx = Vec::new();
    let mut pd_tx = Vec::new();
    let mut policies = Vec::new();
    let mut transfers = Vec::new();
    let mut pdus = Vec::new();
    let mut signal_rows = Vec::new();
    let mut array_initializers = Vec::new();
    let mut groups = std::collections::BTreeMap::<&str, (usize, usize)>::new();
    let mut com_private_data = String::new();
    for signal in signals::pdus(&description.signals) {
        let route = description
            .routes
            .iter()
            .find(|route| route.pdu == signal.global_pdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&signal.global_pdu))?;
        // Tx IDs are passed to PduR_ComTransmit; Rx IDs are provided by COM.
        let pdu = if signal.receive {
            name("Com", "ComIPdu", &signal.com_pdu)
        } else {
            name("PduR", "PduRSrcPdu", &route.source)
        };
        let can_if = name(
            "CanIf",
            if signal.receive {
                "CanIfRxPduCfg"
            } else {
                "CanIfTxPduCfg"
            },
            &signal.can_if_pdu,
        );
        let source = name("PduR", "PduRSrcPdu", &route.source);
        let ls_source = name("LSduR", "LSduRPathSourcePdu", &route.source);
        let first = signal_rows.len();
        let mut seen = std::collections::BTreeSet::new();
        let mut members = description
            .signals
            .iter()
            .filter(|member| {
                member.com_pdu == signal.com_pdu && seen.insert(member.com_signal.as_str())
            })
            .collect::<Vec<_>>();
        let group_path = |member: &signals::SignalChannel| {
            member
                .group_member
                .as_ref()
                .map(|group| group.group.clone())
        };
        if members.iter().any(|member| member.group_member.is_some()) {
            members.sort_by_key(|member| (group_path(member), &member.com_signal));
        }
        for member in members {
            let kind = if member.group_member.is_some() {
                "ComGroupSignal"
            } else {
                "ComSignal"
            };
            let signal_id = name("Com", kind, &member.com_signal);
            let (target, first_member) = if let Some(group) = &member.group_member {
                let entry = groups.entry(&group.group).or_insert((signal_rows.len(), 0));
                entry.1 += 1;
                (group.group.as_str(), entry.1 == 1)
            } else {
                (member.com_signal.as_str(), true)
            };
            let reception = com
                .receptions
                .iter()
                .find(|rx| first_member && rx.signal == target);
            let timeout = match reception {
                Some(rx) => periods(
                    rx.timeout_ms,
                    com.receive_main.period_ms,
                    &com.receive_main.path,
                )?,
                None => 0,
            };
            let ack = com.acknowledgements.get(target).filter(|_| first_member);
            let callback = if let Some(user) = ack {
                let kind = if member.group_member.is_some() {
                    "ComUserSignalGroup"
                } else {
                    "ComUserSignal"
                };
                name("Rte", kind, user)
            } else {
                reception.map_or_else(|| "0u".into(), com::ComReception::symbolic_name)
            };
            if !com.policies.is_empty() {
                let event = if first_member && com.triggers.contains(target) {
                    "TRUE"
                } else {
                    "FALSE"
                };
                let notify = if ack.is_some() {
                    "&Rte_COMCbkTAck"
                } else {
                    "NULL_PTR"
                };
                transfers.push(row(&format!("{event}, {notify}")));
            }
            let depth = reception.map_or(0, |rx| rx.snapshot_depth);
            let (initial, array) = if member.array_initial.is_empty() {
                (
                    member.initial_value & ((1i64 << member.bit_length) - 1),
                    "NULL_PTR".to_owned(),
                )
            } else {
                let array = format!("com_array_initial_{}", signal_rows.len());
                array_initializers.push((array.clone(), member.array_initial.clone()));
                (0, array)
            };
            signal_rows.push(row(&format!(
                "{signal_id}, COM_{}, {}u, {}u, {}, {initial}u, {timeout}u, {callback}, {array}, {depth}u",
                member.native_type.to_ascii_uppercase(),
                member.start_bit,
                member.bit_length,
                if member.big_endian { "TRUE" } else { "FALSE" },
            )));
        }
        if let Some(policy) = com.policies.get(&signal.com_pdu) {
            let mut binding = "NULL_PTR".to_string();
            if let Some(format) = &policy.protection {
                let index = policies.len();
                let mut list = "NULL_PTR".to_string();
                if let Some(ids) = format.list {
                    list = format!("com_ids_{index}");
                    config_data(
                        &mut com_private_data,
                        "Com",
                        &format!("static const uint8 {list}[]"),
                        &ids.iter()
                            .map(|v| Item::Value(format!("{v}u")))
                            .collect::<Vec<_>>(),
                    );
                }
                let name = format!("com_protection_{index}");
                config_data(
                    &mut com_private_data,
                    "Com",
                    &format!("static const Com_ProtectionType {name}"),
                    &values(&format!(
                        "{}, {}u, {}u, {}u, {}u, {list}",
                        format.profile, format.crc, format.bit, format.delta, format.id
                    )),
                );
                binding = format!("&{name}");
            }
            let hook = policy
                .hook
                .as_ref()
                .map_or_else(|| "NULL_PTR".to_owned(), |name| format!("&{name}"));
            let (tx, rx) = if signal.receive {
                ("NULL_PTR", hook.as_str())
            } else {
                (hook.as_str(), "NULL_PTR")
            };
            let direct = if policy.direct { "TRUE" } else { "FALSE" };
            policies.push(row(&format!(
                "{}u, {}u, {}u, {direct}, {}u, {tx}, {rx}, {binding}, NULL_PTR",
                policy.period, policy.delay, policy.repetition, policy.count
            )));
        }
        let count = signal_rows.len() - first;
        let deferred = com.deferred.get(&signal.com_pdu).copied().unwrap_or(0);
        let startup = if com.first_ticks.is_empty() {
            String::new()
        } else {
            format!(
                ", {}u",
                com.first_ticks.get(&signal.com_pdu).copied().unwrap_or(0)
            )
        };
        pdus.push(row(&format!(
            "{pdu}, {}, {}u, {}u, {first}u, {count}u, {deferred}u{startup}",
            if signal.receive { "TRUE" } else { "FALSE" },
            signal.pdu_length,
            signal.unused_byte
        )));
        let (controller, hoh) = can_if_route(description, &signal.can_if_pdu, signal.receive)?;
        let length = signal.pdu_length;
        let offset = signal.frame_offset;
        let frame_length = if offset == 0 && length == signal.dlc {
            0
        } else {
            signal.dlc
        };
        if signal.receive {
            receive.push(row(&format!(
                "0x{:X}u, {can_if}, {length}u, {}, {controller}, {hoh}, {offset}u, {frame_length}u, CANIF_UL_LSDUR",
                signal.encoded_id(),
                if signal.accepts_fd { "TRUE" } else { "FALSE" }
            )));
            ls_rx.push(row(&format!(
                "{ls_source}, {source}, &PduR_CanIfRxIndication"
            )));
            pd_rx.push(row(&format!(
                "{source}, {pdu}, &Com_RxIndication, NULL_PTR, 0u"
            )));
        } else {
            transmit.push(row(&format!(
                "0x{:X}u, {can_if}, {length}u, {controller}, {hoh}, {offset}u, {frame_length}u",
                signal.encoded_id()
            )));
            if let Some((_, id)) = mode
                .network
                .can_nm
                .iter()
                .filter_map(|nm| nm.options.user.as_ref())
                .find(|(path, _)| path == &signal.global_pdu)
            {
                pd_tx.push(row(&format!("PDUR_UP_COM, {source}, PDUR_LO_CANNM, {id}u, &CanNm_Transmit, &Com_TxConfirmation, &Com_TriggerTransmit")));
                continue;
            }
            ls_tx.push(row(&format!(
                "LSDUR_UP_PDUR, {ls_source}, {can_if}, &PduR_CanIfTxConfirmation, &PduR_CanIfTriggerTransmit"
            )));
            pd_tx.push(row(&format!("PDUR_UP_COM, {source}, PDUR_LO_LSDUR, {ls_source}, &LSduR_PduRTransmit, &Com_TxConfirmation, &Com_TriggerTransmit")));
        }
    }
    for route in &description.routes {
        let Some(gateway) = &route.gateway else {
            continue;
        };
        let rx = &gateway.receive;
        let tx = &gateway.transmit;
        let rx_pdu = name("CanIf", "CanIfRxPduCfg", &rx.can_if_pdu);
        let tx_pdu = name("CanIf", "CanIfTxPduCfg", &tx.can_if_pdu);
        let (rx_controller, hrh) = can_if_route(description, &rx.can_if_pdu, true)?;
        let (tx_controller, hth) = can_if_route(description, &tx.can_if_pdu, false)?;
        let pd_source = name("PduR", "PduRSrcPdu", &route.source);
        let pd_destination = name("PduR", "PduRDestPdu", &route.destination);
        let ls_source = name("LSduR", "LSduRPathSourcePdu", &route.source);
        let ls_destination = name("LSduR", "LSduRPathDestPdu", &route.destination);
        receive.push(row(&format!(
            "0x{:X}u, {rx_pdu}, {}u, {}, {rx_controller}, {hrh}, 0u, 0u, CANIF_UL_LSDUR",
            rx.can_id,
            rx.length,
            if rx.accepts_fd { "TRUE" } else { "FALSE" }
        )));
        transmit.push(row(&format!(
            "0x{:X}u, {tx_pdu}, {}u, {tx_controller}, {hth}, 0u, 0u",
            tx.can_id, tx.length
        )));
        ls_rx.push(row(&format!(
            "{ls_source}, {pd_source}, &PduR_CanIfRxIndication"
        )));
        ls_tx.push(row(&format!(
            "LSDUR_UP_PDUR, {ls_destination}, {tx_pdu}, &PduR_CanIfTxConfirmation, NULL_PTR"
        )));
        pd_rx.push(row(&format!(
            "{pd_source}, {pd_destination}, NULL_PTR, &LSduR_PduRTransmit, {}u",
            tx.length
        )));
    }
    for (name, bytes) in array_initializers {
        let bytes = bytes
            .iter()
            .map(|byte| c_layout::Item::Value(format!("{byte}u")))
            .collect::<Vec<_>>();
        config_data(
            &mut com_private_data,
            "Com",
            &format!("static const uint8 {name}[]"),
            &bytes,
        );
    }
    // Com.h omits first_ticks when COM_FIRST_TIMEOUT is off.
    let pdu_members = if com.first_ticks.is_empty() {
        &COM_PDU_MEMBERS[..COM_PDU_MEMBERS.len() - 1]
    } else {
        COM_PDU_MEMBERS
    };
    labeled_config_data(
        &mut com_private_data,
        "Com",
        "static const Com_PduConfigType com_pdus[]",
        &pdus,
        pdu_members,
        false,
    );
    config_data(
        &mut com_private_data,
        "Com",
        "static const Com_SignalConfigType com_signals[]",
        &signal_rows,
    );
    let extra = if policies.is_empty() {
        ""
    } else {
        config_data(
            &mut com_private_data,
            "Com",
            "static const Com_PolicyType com_policies[]",
            &policies,
        );
        config_data(
            &mut com_private_data,
            "Com",
            "static const Com_TransferType com_transfers[]",
            &transfers,
        );
        ", com_policies, com_transfers"
    };
    let group_count = groups.len();
    if !groups.is_empty() {
        let rows = groups
            .into_iter()
            .map(|(group, (first, count))| {
                let id = name("Com", "ComSignalGroup", group);
                row(&format!("{id}, {first}u, {count}u"))
            })
            .collect::<Vec<_>>();
        config_data(
            &mut com_private_data,
            "Com",
            "static const Com_SignalGroupConfigType com_groups[]",
            &rows,
        );
    }
    let group_table = if group_count == 0 {
        "NULL_PTR"
    } else {
        "com_groups"
    };
    config.private_data.push_str(&com_private_data);
    let receive_group = name("Com", "ComIPduGroup", &com.receive_group.path);
    // COM_EXTENDED adds policies and transfers to both delivery modes.
    let config_members = if policies.is_empty() {
        &COM_CONFIG_MEMBERS[..COM_CONFIG_MEMBERS.len() - 2]
    } else {
        COM_CONFIG_MEMBERS
    };
    let config_values = |reject: &str| {
        values(&format!(
            "com_pdus, {}u, com_signals, {}u, {receive_group}, &Rte_COMCbk, &Rte_COMCbkRxTOut, &PduR_ComTransmit, &{reject}, {group_table}, {group_count}u{extra}",
            pdus.len(),
            signal_rows.len(),
        ))
    };
    labeled_config_data(
        &mut config.private_data,
        "Com",
        "static const Com_ConfigType com_config",
        &config_values("Ecu_ComRecordRejection"),
        config_members,
        true,
    );
    let mut com_public_data = String::new();
    if delivery_mode.is_config_only() {
        labeled_config_data(
            &mut com_public_data,
            "Com",
            "const Com_ConfigType Com_Config",
            &config_values("Com_ConfigNoopTxRejection"),
            config_members,
            false,
        );
    }
    Ok(RoutingTables {
        can_if_configuration,
        ls_configuration,
        pd_configuration,
        com_private_data,
        com_public_data,
        receive,
        transmit,
        ls_rx,
        ls_tx,
        pd_rx,
        pd_tx,
        tp_routes: Vec::new(),
        rx_filters: Vec::new(),
    })
}

pub(super) fn emit_post_build_modules(
    description: &PlanDescription,
    symbolic: &symbolic_names::Names,
    delivery_mode: crate::arxml::DeliveryMode,
    routing: &mut RoutingTables,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut filters = std::mem::take(&mut routing.rx_filters);
    let mut cdd_api = super::diagnostic::client_api(description, &mut routing.pd_configuration)?;
    let mut cdd_receive = false;
    let mut cdd_transmit = false;
    for route in &description.routes {
        let Some(cdd) = &route.cdd else {
            continue;
        };
        let prefix = &cdd.prefix;
        let (controller, hoh) = can_if_route(description, &cdd.can_if_pdu, route.receive)?;
        let pd_source = name("PduR", "PduRSrcPdu", &route.source);
        let pd_destination = name("PduR", "PduRDestPdu", &route.destination);
        let ls_source = name("LSduR", "LSduRPathSourcePdu", &route.source);
        if route.receive {
            let id = name("CanIf", "CanIfRxPduCfg", &cdd.can_if_pdu);
            let (kind, limit) = match cdd.filter {
                Filter::Exact => ("CANIF_RX_EXACT", 0),
                Filter::Range(limit) => ("CANIF_RX_RANGE", limit),
                Filter::Mask(limit) => ("CANIF_RX_MASK", limit),
            };
            filters.push(row(&format!("{id}, {kind}, 0x{limit:X}u")));
            routing.receive.push(row(&format!(
                "0x{:X}u, {id}, {}u, {}, {controller}, {hoh}, 0u, 0u, CANIF_UL_LSDUR",
                cdd.can_id,
                cdd.length,
                if cdd.accepts_fd { "TRUE" } else { "FALSE" }
            )));
            routing.ls_rx.push(row(&format!(
                "{ls_source}, {pd_source}, &PduR_CanIfRxIndication"
            )));
            routing.pd_rx.push(row(&format!(
                "{pd_source}, {pd_destination}, &{prefix}_RxIndication, NULL_PTR, 0u"
            )));
            if !cdd_receive {
                cdd_api.push_str(&format!(
                    "/** Consume one raw CAN frame.\n * @param[in] id Configured CDD receive handle.\n * @param[in] info Borrowed payload and CAN_ID_32 metadata.\n * @par Return\n * None.\n * Preconditions: A configured PduR route.\n * Context: CAN receive indication outside exclusive areas.\n * Reentrancy: Reentrant for different PDUs.\n * Ownership: Borrowed until return.\n */\nvoid {prefix}_RxIndication(PduIdType id, const PduInfoType *info);\n"
                ));
                cdd_receive = true;
            }
        } else {
            let id = name("CanIf", "CanIfTxPduCfg", &cdd.can_if_pdu);
            routing.transmit.push(row(&format!(
                "0x{:X}u, {id}, {}u, {controller}, {hoh}, 0u, 0u",
                cdd.can_id, cdd.length
            )));
            routing.ls_tx.push(row(&format!(
                "{}, {pd_destination}, {id}, &PduR_CanIfTxConfirmation, NULL_PTR",
                "LSDUR_UP_PDUR"
            )));
            routing.pd_tx.push(row(&format!(
                "PDUR_UP_CDD, {pd_source}, PDUR_LO_LSDUR, {pd_destination}, &LSduR_PduRTransmit, &{prefix}_TxConfirmation, NULL_PTR"
            )));
            if !cdd_transmit {
                cdd_api.push_str(&format!(
                    "/** Complete a raw CAN transmission.\n * @param[in] id Configured CDD transmit handle.\n * @param[in] result Transmission result.\n * @par Return\n * None.\n * Preconditions: The request was accepted.\n * Context: CAN transmit confirmation outside exclusive areas.\n * Reentrancy: Reentrant for different PDUs.\n * Ownership: No borrowed data.\n */\nvoid {prefix}_TxConfirmation(PduIdType id, Std_ReturnType result);\n"
                ));
                cdd_api.push_str(&c_layout::section("PDUR", "PduR", "CODE", true));
                cdd_api.push_str(&format!(
                    "/** Forward a CDD frame to its configured lower PDU (SWS_PduR_00406, 00504).\n * @param[in] id Configured CDD transmit handle.\n * @param[in] info Bytes of the CAN frame.\n * @return E_OK when accepted, otherwise E_NOT_OK.\n * Preconditions: A configured CDD transmit route.\n * Context: Application, outside exclusive areas.\n * Reentrancy: Reentrant for different PDUs.\n * Ownership: The caller owns the bytes until return.\n */\nPDUR_SEC_CODE Std_ReturnType PduR_{prefix}Transmit(PduIdType id, const PduInfoType *info);\n"
                ));
                cdd_api.push_str(&c_layout::section("PDUR", "PduR", "CODE", false));
                cdd_transmit = true;
            }
        }
    }
    let [can_rx, can_tx, ls_rx, ls_tx, pd_rx, pd_tx] = [
        ("CanIf", "can_rx", "CanIf_RxPduConfigType", &routing.receive),
        (
            "CanIf",
            "can_tx",
            "CanIf_TxPduConfigType",
            &routing.transmit,
        ),
        ("LSduR", "ls_rx", "LSduR_RxRouteType", &routing.ls_rx),
        ("LSduR", "ls_tx", "LSduR_TxRouteType", &routing.ls_tx),
        ("PduR", "pd_rx", "PduR_RxRouteType", &routing.pd_rx),
        ("PduR", "pd_tx", "PduR_TxRouteType", &routing.pd_tx),
    ]
    .map(|(scope, name, ty, entries)| {
        if entries.is_empty() {
            return "NULL_PTR";
        }
        let owner = match scope {
            "LSduR" => &mut routing.ls_configuration,
            "PduR" => &mut routing.pd_configuration,
            _ => &mut routing.can_if_configuration,
        };
        config_data(
            owner,
            scope,
            &format!("static const {ty} {name}[]"),
            entries,
        );
        name
    });
    let controllers = description
        .configuration
        .iter()
        .filter(|record| short_name(&record.definition) == "CanIfCtrlCfg")
        .map(|record| {
            let driver = configured_reference(description, &record.path, "CanIfCtrlCanCtrlRef")?;
            Ok(row(&format!(
                "{}, {}",
                name("CanIf", "CanIfCtrlCfg", &record.path),
                name("Can", "CanController", driver)
            )))
        })
        .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
    config_data(
        &mut routing.can_if_configuration,
        "CanIf",
        "static const CanIf_ControllerConfigType canif_bindings[]",
        &controllers,
    );
    let mode = description.ecu_mode()?;
    let has_cdd = mode.channels.iter().any(|channel| channel.is_cdd());
    let has_osek = !mode.network.osek_nm.is_empty();
    let osek_bus_off_dispatch = if has_osek {
        let mut lines = String::new();
        for (idx, nm) in mode.network.osek_nm.iter().enumerate() {
            let ctrl = name("CanIf", "CanIfCtrlCfg", &nm.controller);
            let comm = name("ComM", "ComMChannel", &nm.channel);
            let kw = if idx == 0 { "if" } else { "else if" };
            lines.push_str(&format!(
                "    {kw} (controller == {ctrl})\n    {{\n        OsekNm_BusOff({comm});\n    }}\n"
            ));
        }
        lines.push_str("    else\n    {\n        /* Controller does not belong to an OsekNm channel. */\n    }\n");
        lines
    } else {
        String::new()
    };
    let mut can_if_callbacks = String::new();
    let (mode_callback, bus_off_callback) = if delivery_mode.is_config_only() {
        match (has_cdd, mode.network.can_sm.is_empty(), has_osek) {
            (false, _, false) => ("&CanSM_ControllerModeIndication", "&CanSM_ControllerBusOff"),
            (false, _, true) => {
                config_callbacks(
                    &mut routing.can_if_configuration,
                    "CanIf",
                    "static RTE_CanIf_SEC_CODE void CanIf_ConfigControllerBusOff(uint8 controller);\n",
                );
                can_if_callbacks.push_str(&c_layout::section("RTE_CanIf", "Rte", "CODE", true));
                can_if_callbacks.push_str(&format!(
                    "static RTE_CanIf_SEC_CODE void CanIf_ConfigControllerBusOff(uint8 controller)\n{{\n    CanSM_ControllerBusOff(controller);\n{osek_bus_off_dispatch}}}\n"
                ));
                can_if_callbacks.push_str(&c_layout::section("RTE_CanIf", "Rte", "CODE", false));
                (
                    "&CanSM_ControllerModeIndication",
                    "&CanIf_ConfigControllerBusOff",
                )
            }
            // Legacy CDD-only host BusSM has no standard target counterpart; leave NULL_PTR
            // for the external target integrator to bind its CanSM/BusSM callbacks.
            (true, true, _) => ("NULL_PTR", "NULL_PTR"),
            (true, false, _) => {
                let ids = mode
                    .network
                    .can_sm
                    .iter()
                    .flat_map(|net| &net.controllers)
                    .map(|path| Item::Value(name("CanIf", "CanIfCtrlCfg", path)))
                    .collect::<Vec<_>>();
                config_data(
                    &mut routing.can_if_configuration,
                    "CanIf",
                    "static const uint8 cansm_controllers[]",
                    &ids,
                );
                config_callbacks(
                    &mut routing.can_if_configuration,
                    "CanIf",
                    "static RTE_CanIf_SEC_CODE void CanIf_ConfigControllerModeIndication(uint8 controller, Can_ControllerStateType mode);\nstatic RTE_CanIf_SEC_CODE void CanIf_ConfigControllerBusOff(uint8 controller);\n",
                );
                can_if_callbacks.push_str(&c_layout::section("RTE_CanIf", "Rte", "CODE", true));
                can_if_callbacks.push_str(&format!(
                    r#"static RTE_CanIf_SEC_CODE boolean CanIf_ConfigUsesCanSM(uint8 controller)
{{
    boolean uses_cansm = FALSE;
    for (uint16 i = 0u; i < (sizeof(cansm_controllers) / sizeof(cansm_controllers[0])); ++i) {{
        if (cansm_controllers[i] == controller) {{
            uses_cansm = TRUE;
            break;
        }}
    }}
    return uses_cansm;
}}
static RTE_CanIf_SEC_CODE void CanIf_ConfigControllerModeIndication(
    uint8 controller,
    Can_ControllerStateType mode)
{{
    if (CanIf_ConfigUsesCanSM(controller) == TRUE) {{
        CanSM_ControllerModeIndication(controller, mode);
    }}
}}
static RTE_CanIf_SEC_CODE void CanIf_ConfigControllerBusOff(uint8 controller)
{{
    if (CanIf_ConfigUsesCanSM(controller) == TRUE) {{
        CanSM_ControllerBusOff(controller);
    }}
{osek_bus_off_dispatch}}}
"#
                ));
                can_if_callbacks.push_str(&c_layout::section("RTE_CanIf", "Rte", "CODE", false));
                (
                    "&CanIf_ConfigControllerModeIndication",
                    "&CanIf_ConfigControllerBusOff",
                )
            }
        }
    } else {
        let callback_owner = match (has_cdd, mode.network.can_sm.is_empty()) {
            (false, _) => "CanSM",
            (true, true) => "Ecu_HostBusSM",
            (true, false) => "Ecu",
        };
        if callback_owner == "Ecu" {
            let ids = mode
                .network
                .can_sm
                .iter()
                .flat_map(|net| &net.controllers)
                .map(|path| Item::Value(name("CanIf", "CanIfCtrlCfg", path)))
                .collect::<Vec<_>>();
            config_data(
                &mut routing.can_if_configuration,
                "CanIf",
                "static const uint8 cansm_controllers[]",
                &ids,
            );
            config_callbacks(
                &mut routing.can_if_configuration,
                "Ecu",
                "static RTE_Ecu_SEC_CODE void Ecu_ControllerModeIndication(uint8 controller, Can_ControllerStateType mode);\nstatic RTE_Ecu_SEC_CODE void Ecu_ControllerBusOff(uint8 controller);\n",
            );
            can_if_callbacks.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
            can_if_callbacks.push_str(&format!(
                r#"static RTE_Ecu_SEC_CODE boolean Ecu_UsesCanSM(uint8 controller)
{{
    boolean uses_cansm = FALSE;
    for (uint16 i = 0u; i < (sizeof(cansm_controllers) / sizeof(cansm_controllers[0])); ++i) {{
        if (cansm_controllers[i] == controller) {{
            uses_cansm = TRUE;
            break;
        }}
    }}
    return uses_cansm;
}}
static RTE_Ecu_SEC_CODE void Ecu_ControllerModeIndication(uint8 controller, Can_ControllerStateType mode)
{{
    if (Ecu_UsesCanSM(controller)) {{
        CanSM_ControllerModeIndication(controller, mode);
    }} else {{
        Ecu_HostBusSM_ControllerModeIndication(controller, mode);
    }}
}}
static RTE_Ecu_SEC_CODE void Ecu_ControllerBusOff(uint8 controller)
{{
    if (Ecu_UsesCanSM(controller)) {{
        CanSM_ControllerBusOff(controller);
    }} else {{
        Ecu_HostBusSM_ControllerBusOff(controller);
    }}
{osek_bus_off_dispatch}}}
"#
            ));
            can_if_callbacks.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
        } else if callback_owner == "CanSM" && has_osek {
            config_callbacks(
                &mut routing.can_if_configuration,
                "Ecu",
                "static RTE_Ecu_SEC_CODE void Ecu_ControllerBusOff(uint8 controller);\n",
            );
            can_if_callbacks.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
            can_if_callbacks.push_str(&format!(
                "static RTE_Ecu_SEC_CODE void Ecu_ControllerBusOff(uint8 controller)\n{{\n    CanSM_ControllerBusOff(controller);\n{osek_bus_off_dispatch}}}\n"
            ));
            can_if_callbacks.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
        }
        match (callback_owner, has_osek) {
            ("CanSM", false) => ("&CanSM_ControllerModeIndication", "&CanSM_ControllerBusOff"),
            ("CanSM", true) => ("&CanSM_ControllerModeIndication", "&Ecu_ControllerBusOff"),
            ("Ecu_HostBusSM", _) => (
                "&Ecu_HostBusSM_ControllerModeIndication",
                "&Ecu_HostBusSM_ControllerBusOff",
            ),
            _ => ("&Ecu_ControllerModeIndication", "&Ecu_ControllerBusOff"),
        }
    };
    let buffer_routes: Vec<_> = description
        .ecu_communication()?
        .tx_buffer_routes
        .iter()
        .map(|route| {
            row(&format!(
                "{}, {}u, {}u",
                name("CanIf", "CanIfTxPduCfg", &route.pdu),
                route.first,
                route.count
            ))
        })
        .collect();
    let buffers = if buffer_routes.is_empty() {
        "NULL_PTR"
    } else {
        config_data(
            &mut routing.can_if_configuration,
            "CanIf",
            "static const CanIf_TxBufferRouteType canif_buffers[]",
            &buffer_routes,
        );
        "canif_buffers"
    };
    let rx_filters = if filters.is_empty() {
        "NULL_PTR"
    } else {
        config_data(
            &mut routing.can_if_configuration,
            "CanIf",
            "static const CanIf_RxFilterType canif_filters[]",
            &filters,
        );
        "canif_filters"
    };
    routing
        .can_if_configuration
        .push_str(&c_layout::banner("Public Data"));
    let mut transceivers = description
        .cantrcv
        .iter()
        .flat_map(|cfg| &cfg.channels)
        .filter_map(|ch| ch.can_if.as_ref().map(|(path, id)| (*id, path, ch.id)))
        .collect::<Vec<_>>();
    transceivers.sort_by_key(|entry| entry.0);
    let trcv_table = if transceivers.is_empty() {
        "NULL_PTR"
    } else {
        let rows = transceivers
            .iter()
            .map(|(_, path, channel)| {
                let callback = if mode
                    .network
                    .can_sm
                    .iter()
                    .any(|net| net.transceiver.as_ref() == Some(*path))
                {
                    "&CanSM_TransceiverModeIndication"
                } else {
                    "NULL_PTR"
                };
                row(&format!(
                    "{channel}u, &CanTrcv_SetOpMode, &CanTrcv_GetOpMode, {callback}"
                ))
            })
            .collect::<Vec<_>>();
        config_data(
            &mut routing.can_if_configuration,
            "CanIf",
            "static const CanIf_TransceiverType canif_transceivers[]",
            &rows,
        );
        "canif_transceivers"
    };
    config_data(
        &mut routing.can_if_configuration,
        "CanIf",
        "const CanIf_ConfigType CanIf_Config",
        &values(&format!(
            "{can_rx}, {}u, {can_tx}, {}u, {mode_callback}, {bus_off_callback}, canif_bindings, {}u, {buffers}, {}u, {rx_filters}, {}u, {trcv_table}, {}u",
            routing.receive.len(),
            routing.transmit.len(),
            controllers.len(),
            buffer_routes.len(),
            filters.len(),
            transceivers.len()
        )),
    );
    routing
        .ls_configuration
        .push_str(&c_layout::banner("Public Data"));
    config_data(
        &mut routing.ls_configuration,
        "LSduR",
        "const LSduR_PBConfigType LSduR_Config",
        &values(&format!(
            "0u, {ls_rx}, {}u, {ls_tx}, {}u",
            routing.ls_rx.len(),
            routing.ls_tx.len()
        )),
    );
    let configuration_id = "/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRConfigurationId";
    let configuration_id = description
        .configuration
        .iter()
        .find_map(|record| record.parameters.get(configuration_id))
        .and_then(|values| values.first())
        .ok_or_else(|| PlanDiagnostic::plan_premise(configuration_id))?;
    routing
        .pd_configuration
        .push_str(&c_layout::banner("Public Data"));
    config_data(
        &mut routing.pd_configuration,
        "PduR",
        "const PduR_PBConfigType PduR_Config",
        &values(&format!(
            "{configuration_id}u, {pd_rx}, {}u, {pd_tx}, {}u, {}, {}u",
            routing.pd_rx.len(),
            routing.pd_tx.len(),
            if description.has_transport() {
                "tp_routes"
            } else {
                "NULL_PTR"
            },
            routing.tp_routes.len()
        )),
    );
    c_layout::append_banner(
        &mut routing.can_if_configuration,
        "Private Functions",
        &can_if_callbacks,
    );
    // Post-build sets live in <Mip>_PBcfg.c (SWS_BSW_00015).
    for (module, ty, source) in [
        ("CanIf", "CanIf_ConfigType", &routing.can_if_configuration),
        ("PduR", "PduR_PBConfigType", &routing.pd_configuration),
        ("LSduR", "LSduR_PBConfigType", &routing.ls_configuration),
    ] {
        let macros = if module == "LSduR" {
            format!(
                "/* ECUC_LSduR_00004: fixed derived pre-compile selection. */\n{}\n{}",
                c_layout::commented_defines(
                    &[("LSDUR_VERSION_INFO_API", "STD_OFF")],
                    "Version information API disabled.",
                ),
                c_layout::commented_defines(
                    symbolic
                        .headers
                        .get(module)
                        .map(Vec::as_slice)
                        .unwrap_or_default(),
                    "Generated handle.",
                )
            )
        } else {
            c_layout::required_defines(
                symbolic
                    .headers
                    .get(module)
                    .map(Vec::as_slice)
                    .unwrap_or_default(),
                "Generated handle.",
                "TPS_ECUC_02108",
            )
        };
        let mut body = c_layout::banner("Version Checks")
            + &c_layout::release_check(&format!("{module}_Cfg.h"), "Rte_MemMap.h", "MEMMAP");
        c_layout::append_banner(&mut body, "Public Macros", &macros);
        body.push_str(&format!(
            "{}{}extern const {ty} {module}_Config RTE_{module}_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED;\n{}",
            c_layout::banner("Public Data"),
            c_layout::section(&format!("RTE_{module}"), "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
            c_layout::section(&format!("RTE_{module}"), "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        ));
        if module == "PduR" {
            c_layout::append_banner(&mut body, "Public Functions & Callbacks", &cdd_api);
        }
        outputs.emit(
            ECU,
            format!("include/{module}_Cfg.h"),
            header(
                module,
                &format!("{}_CFG_H", module.to_uppercase()),
                &format!("#include \"{module}.h\"\n#include \"MemMap_Version.h\"\n"),
                &body,
            ),
        )?;
        let source = if module == "LSduR" {
            source.to_owned()
        } else {
            format!(
                "{source}{}",
                c_layout::release_check(&format!("{module}_PBcfg.c"), "Rte_MemMap.h", "MEMMAP")
            )
        };
        outputs.emit(ECU, format!("src/{module}_PBcfg.c"), source)?;
    }
    if delivery_mode.is_config_only() {
        let mut com_pbcfg_hdr_body = c_layout::banner("Version Checks")
            + &c_layout::release_check("Com_PBcfg.h", "Com.h", "COM")
            + &c_layout::release_check("Com_PBcfg.h", "Rte_MemMap.h", "MEMMAP");
        com_pbcfg_hdr_body.push_str(&format!(
            "{}{}extern const Com_ConfigType Com_Config RTE_Com_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED;\n{}",
            c_layout::banner("Public Data"),
            c_layout::section("RTE_Com", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
            c_layout::section("RTE_Com", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
        ));
        outputs.emit(
            ECU,
            "include/Com_PBcfg.h",
            header(
                "Com",
                "COM_PBCFG_H",
                "#include \"Com.h\"\n#include \"MemMap_Version.h\"\n",
                &com_pbcfg_hdr_body,
            ),
        )?;

        let mut com_pbcfg = format!(
            r#"/** @file Source-derived selected Com configuration. */
#define RTE_CORE
{includes}#include "Com_PBcfg.h"
#include "PduR_Cfg.h"
#include "PduR_Com.h"
#include "Rte_Cfg.h"
#include "Rte_Com.h"
{versions}"#,
            includes = c_layout::banner("Includes"),
            versions = c_layout::banner("Version Checks"),
        );
        for (hdr, prefix) in [
            ("Com_PBcfg.h", "COM"),
            ("PduR_Cfg.h", "PDUR"),
            ("PduR_Com.h", "PDUR"),
            ("Rte_Cfg.h", "RTE"),
            ("Rte_Com.h", "RTE"),
        ] {
            com_pbcfg.push_str(&c_layout::release_check("Com_PBcfg.c", hdr, prefix));
        }
        com_pbcfg.push_str(&c_layout::banner("Private Data"));
        config_callbacks(
            &mut com_pbcfg,
            "Com",
            "static RTE_Com_SEC_CODE void Com_ConfigNoopTxRejection(PduIdType id, Std_ReturnType result);\n",
        );
        com_pbcfg.push_str(&routing.com_private_data);
        com_pbcfg.push_str(&c_layout::banner("Public Data"));
        com_pbcfg.push_str(&routing.com_public_data);
        let noop_fn = format!(
            "{}static RTE_Com_SEC_CODE void Com_ConfigNoopTxRejection(PduIdType id, Std_ReturnType result)\n{{\n    (void)id;\n    (void)result;\n}}\n{}",
            c_layout::section("RTE_Com", "Rte", "CODE", true),
            c_layout::section("RTE_Com", "Rte", "CODE", false),
        );
        c_layout::append_banner(&mut com_pbcfg, "Private Functions", &noop_fn);
        com_pbcfg.push_str(&c_layout::release_check(
            "Com_PBcfg.c",
            "Rte_MemMap.h",
            "MEMMAP",
        ));
        outputs.emit(ECU, "src/Com_PBcfg.c", com_pbcfg)?;
    }
    Ok(())
}

pub(super) fn emit_host_frame_policy(
    description: &PlanDescription,
    composition: &composition::CompositionContract,
    communication: &can_runtime::CommunicationRuntimeContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let channel_name = |physical: &str| {
        communication
            .channels
            .iter()
            .find(|channel| channel.physical_channel == physical)
            .map(|channel| name("Can", "CanController", &channel.controller))
            .ok_or_else(|| PlanDiagnostic::plan_premise(physical))
    };
    let mut frame_policies = Vec::new();
    for signal in signals::pdus(&description.signals) {
        let endpoint = composition
            .network_endpoints
            .iter()
            .find(|endpoint| endpoint.transport.can_if_pdu == signal.can_if_pdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&signal.can_if_pdu))?;
        let channel = channel_name(&endpoint.channel)?;
        frame_policies.push(row(&format!(
            "0x{:X}u, {channel}, {}u, {}, {}, FALSE",
            signal.encoded_id(),
            signal.dlc,
            if signal.receive { "TRUE" } else { "FALSE" },
            if signal.accepts_fd { "TRUE" } else { "FALSE" },
        )));
    }
    let mut frame_tx = std::collections::BTreeSet::new();
    for tp in description.transports() {
        let channel = channel_name(&tp.physical_channel)?;
        frame_policies.push(row(&format!(
            "0x{:X}u, {channel}, {}u, TRUE, {}, {}",
            tp.encoded_request_id(),
            if tp.request_fd {
                tp.rx_max_dl
            } else {
                tp.rx_min_dl
            },
            if tp.request_accepts_fd {
                "TRUE"
            } else {
                "FALSE"
            },
            if tp.request_fd { "TRUE" } else { "FALSE" },
        )));
        if frame_tx.insert(&tp.can_if_tx_pdu) {
            frame_policies.push(row(&format!(
                "0x{:X}u, {channel}, {}u, FALSE, FALSE, FALSE",
                tp.encoded_response_id(),
                tp.tx_dl
            )));
        }
    }
    if let Some(xcp) = &description.xcp {
        for (route, receive) in [(&xcp.rx, "TRUE"), (&xcp.tx, "FALSE")] {
            let channel = channel_name(&route.channel)?;
            frame_policies.push(row(&format!(
                "0x{:X}u, {channel}, {}u, {receive}, FALSE, FALSE",
                route.can_id, route.length
            )));
        }
    }
    for nm in &description.ecu_mode()?.network.can_nm {
        for (route, receive) in nm
            .receive
            .iter()
            .map(|route| (route, "TRUE"))
            .chain(nm.transmit.iter().map(|route| (route, "FALSE")))
        {
            let channel = channel_name(&route.channel)?;
            frame_policies.push(row(&format!(
                "0x{:X}u, {channel}, {}u, {receive}, FALSE, FALSE",
                route.can_id, route.length,
            )));
        }
    }
    let mode = description.ecu_mode()?;
    if !mode.network.can_sm.is_empty() {
        let mut rows = Vec::new();
        let mut nm_receive = Vec::new();
        for channel in mode.channels.iter().filter(|channel| channel.can_bus) {
            let driver = communication
                .channels
                .iter()
                .find(|driver| driver.can_if_controller == channel.can_if_controller)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&channel.channel))?;
            let user = mode
                .users
                .iter()
                .find(|user| user.channels == [channel.channel.as_str()]);
            let handle = name("ComM", "ComMChannel", &channel.channel);
            let controlled = user.map_or_else(
                || "COMM_NOT_USED_USER_ID".into(),
                |user| name("ComM", "ComMUser", &user.path),
            );
            let provider = if channel.nm_variant.c_name() == "COMM_NM_NONE" {
                "FALSE"
            } else {
                "TRUE"
            };
            rows.push(row(&format!(
                "{handle}, {}, {}, {controlled}, {provider}",
                name("Can", "CanController", &driver.controller),
                name("CanIf", "CanIfCtrlCfg", &driver.can_if_controller),
            )));
            if let Some(nm) = mode
                .network
                .can_nm
                .iter()
                .find(|nm| nm.channel == channel.channel)
            {
                for route in &nm.receive {
                    nm_receive.push(row(&format!(
                        "0x{:X}u, 0x0u, ECU_HOST_NM_WAKE_EXACT, {}, {handle}",
                        route.can_id,
                        name("Can", "CanController", &driver.controller)
                    )));
                }
            }
            if let Some(nm) = mode
                .network
                .osek_nm
                .iter()
                .find(|nm| nm.channel == channel.channel)
            {
                let (filter, limit) = match nm.filter {
                    Filter::Exact => ("ECU_HOST_NM_WAKE_EXACT", 0),
                    Filter::Range(upper) => ("ECU_HOST_NM_WAKE_RANGE", upper),
                    Filter::Mask(mask) => ("ECU_HOST_NM_WAKE_MASK", mask),
                };
                nm_receive.push(row(&format!(
                    "0x{:X}u, 0x{limit:X}u, {filter}, {}, {handle}",
                    nm.receive.can_id,
                    name("Can", "CanController", &driver.controller)
                )));
            }
        }
        let mut selected = String::from(
            "/** @file Generated host network control and admission bindings. */\n#ifndef ECU_HOST_NETWORK_POLICY_H\n#define ECU_HOST_NETWORK_POLICY_H\n#include \"Can_Cfg.h\"\n#include \"CanIf_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
        );
        selected.push_str(&c_layout::section(
            "RTE_Ecu",
            "Rte",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true,
        ));
        selected.push_str(&c_layout::labeled_initializer(
            "static const Ecu_HostNetworkType host_networks[]",
            "RTE_Ecu_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED",
            &rows,
            &["network", "driver", "can_if", "user", "nm"],
        ));
        selected.push_str(" /**< One observation row per CAN channel and host ComM user. */\n");
        let drivers = communication
            .channels
            .iter()
            .filter(|driver| {
                mode.network
                    .can_sm
                    .iter()
                    .any(|network| network.controllers.contains(&driver.can_if_controller))
            })
            .map(|driver| Item::Value(name("Can", "CanController", &driver.controller)))
            .collect::<Vec<_>>();
        selected.push_str("/** Fault injection covers every managed controller. */\n");
        selected.push_str(&c_layout::initializer(
            "static const uint8 host_cansm_drivers[]",
            "RTE_Ecu_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED",
            &drivers,
        ));
        selected.push('\n');
        if !nm_receive.is_empty() {
            selected.push_str(&c_layout::labeled_initializer(
                "static const Ecu_HostNmWakeType host_nm_wake[]",
                "RTE_Ecu_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED",
                &nm_receive,
                &["id", "limit", "filter", "driver", "network"],
            ));
            selected.push_str(" /**< Only these admitted NM frames may wake a receiver. */\n");
        }
        selected.push_str(&c_layout::section(
            "RTE_Ecu",
            "Rte",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false,
        ));
        selected.push_str("#endif\n");
        outputs.emit(ECU, "integration/include/Ecu_HostNetworkPolicy.h", selected)?;
    }
    let host_policy = format!(
        r#"/** @file Generated route policy private to the host batch target. */
#ifndef ECU_HOST_FRAME_POLICY_H
#define ECU_HOST_FRAME_POLICY_H

{start}{policy} /**< Configured frame identities for host admission. */
{stop}#endif
"#,
        start = c_layout::section("RTE_Ecu", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        policy = c_layout::labeled_initializer(
            "static const Ecu_HostFramePolicyType frame_policies[]",
            "RTE_Ecu_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED",
            &frame_policies,
            &["id", "channel", "length", "receive", "dual", "variable"],
        ),
        stop = c_layout::section("RTE_Ecu", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "integration/include/Ecu_HostFramePolicy.h",
        host_policy,
    )
}
