use super::super::{PlanDescription, SignalChannel, can_id};
use super::codec::{format_hex_spaced, signal_value_bounds};
use super::uds::DCM_SESSION_DID;
use super::{
    TestbenchBootloaderType, TestbenchCatalog, TestbenchChannel, TestbenchCommunicationControlInfo,
    TestbenchDemEvent, TestbenchDemInfo, TestbenchDiagnosticInfo, TestbenchDid, TestbenchDirection,
    TestbenchDtcSummary, TestbenchEcuResetInfo, TestbenchEcuResetTypeInfo, TestbenchFrame,
    TestbenchFreezeFrameDid, TestbenchNmCatalog, TestbenchNmChannelCatalog, TestbenchNmRxEndpoint,
    TestbenchOsTaskCatalog, TestbenchProgrammingSessionInfo, TestbenchRestartResponseTiming,
    TestbenchRoutine, TestbenchRoutineSubfunction, TestbenchSecurityLevel, TestbenchSignal,
    TestbenchSignalKind, TestbenchSubfunctionAccess,
};
use std::collections::{BTreeMap, BTreeSet};

fn decode_session_mask(mask: u8) -> Vec<u8> {
    if mask == 0 {
        return vec![0x01, 0x03];
    }
    (1u8..=7u8)
        .filter(|bit| (mask & (1u8 << bit)) != 0)
        .collect()
}

fn decode_optional_session_mask(mask: u8) -> Vec<u8> {
    (1u8..=7u8)
        .filter(|bit| (mask & (1u8 << bit)) != 0)
        .collect()
}

fn decode_security_mask(mask: u64) -> Vec<u8> {
    (1u8..=63u8)
        .filter(|lvl| (mask & (1u64 << lvl)) != 0)
        .collect()
}

fn ecu_reset_type_name(reset_type: u8) -> String {
    match reset_type {
        0x01 => "HardReset".into(),
        0x02 => "KeyOffOnReset".into(),
        0x03 => "SoftReset".into(),
        0x04 => "EnableRapidPowerShutDown".into(),
        0x05 => "DisableRapidPowerShutDown".into(),
        other => format!("Reset_0x{other:02X}"),
    }
}

fn short_name(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, tail)| tail)
}

fn is_signed_native_type(native_type: &str) -> bool {
    matches!(
        native_type.to_ascii_lowercase().as_str(),
        "sint8" | "sint16" | "sint32"
    )
}

impl TestbenchCatalog {
    pub fn initial_dtc_summary(&self) -> TestbenchDtcSummary {
        let dem = self.diagnostic.as_ref().and_then(|d| d.dem.as_ref());
        TestbenchDtcSummary {
            available: dem.is_some()
                && self
                    .diagnostic
                    .as_ref()
                    .is_some_and(|d| d.supported_services.contains(&0x19)),
            queried_epoch_ms: None,
            confirmed_count: 0,
            pending_count: 0,
            total_configured: dem.map_or(0, |dem| dem.events.len() as u32),
            active_dtcs: Vec::new(),
        }
    }

    pub fn from_plan(description: &PlanDescription) -> Self {
        let mut channels = Vec::new();
        let mut channel_id_by_physical = BTreeMap::<String, (u8, String)>::new();

        if let Some(comm) = &description.communication_runtime {
            for ch in &comm.channels {
                let label = format!("CAN{}", ch.controller_id);
                channel_id_by_physical.insert(
                    ch.physical_channel.clone(),
                    (ch.controller_id, label.clone()),
                );
                channels.push(TestbenchChannel {
                    controller_id: ch.controller_id,
                    name: label,
                    physical_channel: ch.physical_channel.clone(),
                    fd_enabled: ch.data_bitrate.is_some(),
                    nominal_bitrate: ch.nominal_bitrate,
                    data_bitrate: ch.data_bitrate,
                    brs: ch.brs,
                });
            }
        }
        if channels.is_empty() {
            channels.push(TestbenchChannel {
                controller_id: 0,
                name: "CAN0".into(),
                physical_channel: "CAN0".into(),
                fd_enabled: false,
                nominal_bitrate: 500_000,
                data_bitrate: None,
                brs: false,
            });
        }
        channels.sort_by_key(|ch| ch.controller_id);

        let resolve_signal_channel = |signal: &SignalChannel| -> (u8, String) {
            if let Some(composition) = &description.composition
                && let Some(ep) = composition
                    .network_endpoints
                    .iter()
                    .find(|ep| ep.transport.can_if_pdu == signal.can_if_pdu)
                && let Some(found) = channel_id_by_physical.get(&ep.channel)
            {
                return found.clone();
            }
            (channels[0].controller_id, channels[0].name.clone())
        };

        let mut gateway_by_rx_pdu = BTreeMap::<String, (u8, u32)>::new();
        for route in &description.routes {
            if let Some(gw) = &route.gateway {
                let tx_ch = channel_id_by_physical
                    .get(&gw.transmit.channel)
                    .map_or(0, |(id, _)| *id);
                gateway_by_rx_pdu.insert(
                    gw.receive.can_if_pdu.clone(),
                    (tx_ch, gw.transmit.can_id & can_id::EXTENDED_MAX),
                );
            }
        }

        let mut rx_timeout_by_signal = BTreeMap::<String, (u32, u32)>::new();
        if let Some(com_rt) = &description.com_runtime {
            for rec in &com_rt.receptions {
                if rec.timeout_ms > 0 || rec.first_timeout_ms > 0 {
                    rx_timeout_by_signal
                        .insert(rec.signal.clone(), (rec.timeout_ms, rec.first_timeout_ms));
                }
            }
        }

        let mut frames_by_key = BTreeMap::<(u8, String), TestbenchFrame>::new();
        for sig in &description.signals {
            let dir_key = if sig.receive { 0u8 } else { 1u8 };
            let key = (dir_key, sig.can_if_pdu.clone());
            let (channel_id, channel_name) = resolve_signal_channel(sig);
            let gw_target = if sig.receive {
                gateway_by_rx_pdu.get(&sig.can_if_pdu).copied()
            } else {
                None
            };
            let sig_timeout = if sig.receive {
                rx_timeout_by_signal
                    .get(&sig.com_signal)
                    .copied()
                    .or_else(|| {
                        sig.group_member
                            .as_ref()
                            .and_then(|m| rx_timeout_by_signal.get(&m.group).copied())
                    })
                    .or_else(|| sig.deadline_ms.filter(|&ms| ms > 0).map(|ms| (ms, 0)))
            } else {
                None
            };
            let entry = frames_by_key.entry(key).or_insert_with(|| TestbenchFrame {
                id: sig.can_if_pdu.clone(),
                name: short_name(&sig.frame).to_owned(),
                frame_path: sig.frame.clone(),
                can_if_pdu: sig.can_if_pdu.clone(),
                channel_id,
                channel_name,
                direction: if sig.receive {
                    TestbenchDirection::Rx
                } else {
                    TestbenchDirection::Tx
                },
                can_id: sig.can_id,
                extended: sig.extended,
                fd: sig.fd,
                accepts_fd: sig.accepts_fd,
                dlc: sig.dlc,
                pdu_length: sig.pdu_length,
                frame_offset: sig.frame_offset,
                unused_byte: sig.unused_byte,
                period_ms: sig.transmit_period_ms,
                timeout_ms: None,
                first_timeout_ms: None,
                gateway_target_channel: gw_target.map(|(ch, _)| ch),
                gateway_target_can_id: gw_target.map(|(_, id)| id),
                signals: Vec::new(),
            });
            if let Some((tmo, first_tmo)) = sig_timeout {
                if tmo > 0 {
                    entry.timeout_ms = Some(entry.timeout_ms.map_or(tmo, |prev| prev.min(tmo)));
                }
                if first_tmo > 0 {
                    entry.first_timeout_ms = Some(
                        entry
                            .first_timeout_ms
                            .map_or(first_tmo, |prev| prev.min(first_tmo)),
                    );
                }
            }
            let signal_kind = TestbenchSignalKind::from_native_type(&sig.native_type);
            let signal_group = sig
                .group_member
                .as_ref()
                .map(|member| short_name(&member.group).to_owned());
            let (signed, initial_value, initial_float, initial_bytes_hex, min_value, max_value) =
                match signal_kind {
                    TestbenchSignalKind::Float32 => {
                        let initial = f32::from_bits(sig.initial_value as u32);
                        let safe_initial = if initial.is_finite() { initial } else { 0.0 };
                        (false, sig.initial_value, Some(safe_initial), None, 0, 0)
                    }
                    TestbenchSignalKind::Uint8N => {
                        let byte_len = usize::from(sig.bit_length / 8);
                        let bytes = if sig.array_initial.len() == byte_len {
                            sig.array_initial.clone()
                        } else {
                            vec![0u8; byte_len]
                        };
                        let hex = if bytes.is_empty() {
                            String::new()
                        } else {
                            format_hex_spaced(&bytes)
                        };
                        (false, 0, None, Some(hex), 0, 0)
                    }
                    TestbenchSignalKind::Boolean => {
                        (false, i64::from(sig.initial_value != 0), None, None, 0, 1)
                    }
                    TestbenchSignalKind::Integer => {
                        let signed = is_signed_native_type(&sig.native_type);
                        let (min_value, max_value) = signal_value_bounds(sig.bit_length, signed);
                        (signed, sig.initial_value, None, None, min_value, max_value)
                    }
                };
            entry.signals.push(TestbenchSignal {
                id: sig.com_signal.clone(),
                name: short_name(&sig.signal).to_owned(),
                com_signal_path: sig.com_signal.clone(),
                frame_path: sig.frame.clone(),
                start_bit: sig.start_bit,
                bit_length: sig.bit_length,
                big_endian: if signal_kind == TestbenchSignalKind::Uint8N {
                    false
                } else {
                    sig.big_endian
                },
                signed,
                native_type: sig.native_type.clone(),
                signal_kind,
                signal_group,
                initial_value,
                initial_float,
                initial_bytes_hex,
                min_value,
                max_value,
                scale_factor: sig.scale_factor,
                scale_offset: sig.scale_offset,
                unit: sig.unit.clone(),
            });
        }

        // Include direct PduR gateway endpoints that have no COM signals.
        for route in &description.routes {
            let Some(gw) = &route.gateway else {
                continue;
            };
            let rx_ch = channel_id_by_physical
                .get(&gw.receive.channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let tx_ch = channel_id_by_physical
                .get(&gw.transmit.channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let rx_raw_id = gw.receive.can_id & can_id::EXTENDED_MAX;
            let tx_raw_id = gw.transmit.can_id & can_id::EXTENDED_MAX;
            frames_by_key
                .entry((0, gw.receive.can_if_pdu.clone()))
                .or_insert_with(|| TestbenchFrame {
                    id: gw.receive.can_if_pdu.clone(),
                    name: short_name(&gw.receive.can_if_pdu).to_owned(),
                    frame_path: gw.receive.can_if_pdu.clone(),
                    can_if_pdu: gw.receive.can_if_pdu.clone(),
                    channel_id: rx_ch.0,
                    channel_name: rx_ch.1,
                    direction: TestbenchDirection::Rx,
                    can_id: rx_raw_id,
                    extended: (gw.receive.can_id & can_id::EXTENDED) != 0,
                    fd: gw.receive.fd_trigger || (gw.receive.can_id & can_id::FD) != 0,
                    accepts_fd: gw.receive.accepts_fd,
                    dlc: gw.receive.length,
                    pdu_length: gw.receive.length,
                    frame_offset: 0,
                    unused_byte: 0,
                    period_ms: None,
                    timeout_ms: None,
                    first_timeout_ms: None,
                    gateway_target_channel: Some(tx_ch.0),
                    gateway_target_can_id: Some(tx_raw_id),
                    signals: Vec::new(),
                });
            frames_by_key
                .entry((1, gw.transmit.can_if_pdu.clone()))
                .or_insert_with(|| TestbenchFrame {
                    id: gw.transmit.can_if_pdu.clone(),
                    name: short_name(&gw.transmit.can_if_pdu).to_owned(),
                    frame_path: gw.transmit.can_if_pdu.clone(),
                    can_if_pdu: gw.transmit.can_if_pdu.clone(),
                    channel_id: tx_ch.0,
                    channel_name: tx_ch.1,
                    direction: TestbenchDirection::Tx,
                    can_id: tx_raw_id,
                    extended: (gw.transmit.can_id & can_id::EXTENDED) != 0,
                    fd: gw.transmit.fd_trigger || (gw.transmit.can_id & can_id::FD) != 0,
                    accepts_fd: gw.transmit.accepts_fd,
                    dlc: gw.transmit.length,
                    pdu_length: gw.transmit.length,
                    frame_offset: 0,
                    unused_byte: 0,
                    period_ms: None,
                    timeout_ms: None,
                    first_timeout_ms: None,
                    gateway_target_channel: None,
                    gateway_target_can_id: None,
                    signals: Vec::new(),
                });
        }

        let mut frames: Vec<TestbenchFrame> = frames_by_key.into_values().collect();
        frames.sort_by(|a, b| {
            (
                a.channel_id,
                a.direction != TestbenchDirection::Rx,
                a.can_id,
            )
                .cmp(&(
                    b.channel_id,
                    b.direction != TestbenchDirection::Rx,
                    b.can_id,
                ))
        });

        let persistence_enabled = description.persistence.is_some();

        let diagnostic = description.diagnostic_transport.as_ref().map(|tp| {
            let (channel_id, channel_name) = channel_id_by_physical
                .get(&tp.physical_channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));

            let mut did_map = BTreeMap::<u16, TestbenchDid>::new();
            for read in &tp.uds.reads {
                did_map.insert(
                    read.id,
                    TestbenchDid {
                        did: read.id,
                        hex: format!("0x{:04X}", read.id),
                        name: if read.name.is_empty() {
                            format!("DID_{:04X}", read.id)
                        } else {
                            read.name.clone()
                        },
                        built_in: false,
                        readable: true,
                        writable: false,
                        byte_length: Some(read.length),
                        sessions: vec![0x01, 0x03],
                        write_sessions: Vec::new(),
                        write_security_levels: Vec::new(),
                        nvm_backed: false,
                    },
                );
            }
            if did_map.is_empty()
                && let Some(diag) = &description.diagnostic
            {
                did_map.insert(
                    diag.did,
                    TestbenchDid {
                        did: diag.did,
                        hex: format!("0x{:04X}", diag.did),
                        name: short_name(&diag.did_object).to_owned(),
                        built_in: false,
                        readable: true,
                        writable: false,
                        byte_length: None,
                        sessions: diag.sessions.clone(),
                        write_sessions: Vec::new(),
                        write_security_levels: Vec::new(),
                        nvm_backed: false,
                    },
                );
            }
            for write in &tp.uds.writes {
                let write_sessions = decode_session_mask(write.access.sessions);
                let write_security_levels = decode_security_mask(write.access.security);
                did_map
                    .entry(write.id)
                    .and_modify(|entry| {
                        entry.writable = true;
                        if entry.byte_length.is_none() {
                            entry.byte_length = Some(write.length);
                        }
                        entry.write_sessions = write_sessions.clone();
                        entry.write_security_levels = write_security_levels.clone();
                    })
                    .or_insert_with(|| TestbenchDid {
                        did: write.id,
                        hex: format!("0x{:04X}", write.id),
                        name: if write.name.is_empty() {
                            format!("DID_{:04X}", write.id)
                        } else {
                            write.name.clone()
                        },
                        built_in: false,
                        readable: false,
                        writable: true,
                        byte_length: Some(write.length),
                        sessions: Vec::new(),
                        write_sessions,
                        write_security_levels,
                        nvm_backed: false,
                    });
            }
            let mut dids: Vec<TestbenchDid> = did_map.into_values().collect();
            dids.push(TestbenchDid {
                did: DCM_SESSION_DID,
                hex: format!("0x{DCM_SESSION_DID:04X}"),
                name: "ActiveDiagnosticSession".into(),
                built_in: true,
                readable: true,
                writable: false,
                byte_length: Some(1),
                sessions: vec![0x01, 0x03],
                write_sessions: Vec::new(),
                write_security_levels: Vec::new(),
                nvm_backed: false,
            });

            let security_levels = tp
                .uds
                .security
                .iter()
                .map(|sec| TestbenchSecurityLevel {
                    level: sec.level,
                    name: if sec.name.is_empty() {
                        format!("Level_{}", sec.level)
                    } else {
                        sec.name.clone()
                    },
                    seed_size: sec.seed_length,
                    key_size: sec.key_length,
                    max_attempts: Some(sec.max_attempts),
                    delay_ms: sec.delay_ms,
                    boot_delay_ms: 0,
                    reset_attempts_on_timeout: sec.reset_attempts,
                })
                .collect();

            let routines = tp
                .uds
                .routines
                .iter()
                .map(|routine| {
                    let mut sessions = BTreeSet::new();
                    let mut sec_levels = BTreeSet::new();
                    let mut subfunctions = Vec::new();
                    for (idx, maybe_action) in routine.actions.iter().enumerate() {
                        if let Some(action) = maybe_action {
                            let sub_sessions = decode_session_mask(action.access.sessions);
                            let sub_sec = decode_security_mask(action.access.security);
                            for &s in &sub_sessions {
                                sessions.insert(s);
                            }
                            for &l in &sub_sec {
                                sec_levels.insert(l);
                            }
                            subfunctions.push(TestbenchRoutineSubfunction {
                                subfunction: (idx as u8) + 1,
                                in_bytes: action.request_length,
                                out_bytes: action.response_length,
                                sessions: sub_sessions,
                                security_levels: sub_sec,
                            });
                        }
                    }
                    TestbenchRoutine {
                        routine_id: routine.id,
                        hex: format!("0x{:04X}", routine.id),
                        name: if routine.name.is_empty() {
                            format!("Routine_{:04X}", routine.id)
                        } else {
                            routine.name.clone()
                        },
                        supports_start: routine.actions[0].is_some(),
                        supports_stop: routine.actions[1].is_some(),
                        supports_results: routine.actions[2].is_some(),
                        start_request_bytes: routine.actions[0]
                            .as_ref()
                            .map_or(0, |a| a.request_length),
                        stop_request_bytes: routine.actions[1]
                            .as_ref()
                            .map_or(0, |a| a.request_length),
                        result_request_bytes: routine.actions[2]
                            .as_ref()
                            .map_or(0, |a| a.request_length),
                        subfunctions,
                        sessions: sessions.into_iter().collect(),
                        security_levels: sec_levels.into_iter().collect(),
                    }
                })
                .collect();

            let snapshot_supported = tp.uds.dem_client.is_some()
                && tp.uds.services.iter().any(|service| {
                    service.sid == 0x19 && (service.subfunctions & (1u64 << 4)) != 0
                });
            let did_name_by_id: BTreeMap<u16, String> = dids
                .iter()
                .map(|entry| (entry.did, entry.name.clone()))
                .collect();

            let dem = description.dem.as_ref().map(|dem_cfg| TestbenchDemInfo {
                status_mask: dem_cfg.status_mask,
                snapshot_supported,
                events: dem_cfg
                    .events
                    .iter()
                    .map(|ev| TestbenchDemEvent {
                        event_id: ev.id,
                        name: if ev.name.is_empty() {
                            format!("Event_{}", ev.id)
                        } else {
                            ev.name.clone()
                        },
                        dtc: ev.dtc,
                        dtc_hex: if ev.dtc == 0 {
                            "—".into()
                        } else {
                            format!("0x{:06X}", ev.dtc)
                        },
                        immediate: ev.immediate,
                        aging_threshold: ev.aging_threshold,
                        freeze_frame_records: ev.records.clone(),
                        freeze_frame_dids: ev
                            .dids
                            .iter()
                            .map(|ff_did| {
                                let name = did_name_by_id
                                    .get(&ff_did.id)
                                    .cloned()
                                    .filter(|n| !n.is_empty())
                                    .or_else(|| {
                                        (!ff_did.name.is_empty()).then(|| ff_did.name.clone())
                                    })
                                    .unwrap_or_else(|| format!("DID_{:04X}", ff_did.id));
                                TestbenchFreezeFrameDid {
                                    did: ff_did.id,
                                    hex: format!("0x{:04X}", ff_did.id),
                                    name,
                                    byte_length: ff_did.length,
                                }
                            })
                            .collect(),
                    })
                    .collect(),
            });

            let mut enabled_set = BTreeSet::from([0x10u8, 0x3Eu8, 0x22u8]);
            for svc in &tp.uds.services {
                enabled_set.insert(svc.sid);
            }
            const CANONICAL_SERVICES: [u8; 11] = [
                0x10, 0x11, 0x3E, 0x22, 0x2E, 0x27, 0x28, 0x31, 0x19, 0x14, 0x85,
            ];
            let supported_services = CANONICAL_SERVICES
                .iter()
                .copied()
                .filter(|sid| enabled_set.contains(sid))
                .collect();

            let control = &tp.uds.control;
            let comm_service = tp.uds.services.iter().find(|svc| svc.sid == 0x28);
            let communication_control = if let Some(svc) = comm_service
                && control.subnets != 0
            {
                let control_types: Vec<u8> = (0u8..=63u8)
                    .filter(|sub| (svc.subfunctions & (1u64 << sub)) != 0)
                    .collect();
                let subnets: Vec<u8> = (0u8..=15u8)
                    .filter(|bit| (control.subnets & (1u16 << bit)) != 0)
                    .collect();
                let enabled = !control_types.is_empty() && !subnets.is_empty();
                let subfunction_access = control_types
                    .iter()
                    .map(|&sub| {
                        let rule = control
                            .sub
                            .iter()
                            .find(|(sid, id, _)| *sid == 0x28 && *id == u16::from(sub))
                            .map(|(_, _, acc)| *acc)
                            .unwrap_or_default();
                        TestbenchSubfunctionAccess {
                            subfunction: sub,
                            sessions: decode_optional_session_mask(rule.sessions),
                            security_levels: decode_security_mask(rule.security),
                        }
                    })
                    .collect();
                TestbenchCommunicationControlInfo {
                    enabled,
                    control_types,
                    communication_types: if enabled {
                        vec![0x01, 0x02, 0x03]
                    } else {
                        Vec::new()
                    },
                    subnets,
                    sessions: decode_optional_session_mask(svc.access.sessions),
                    security_levels: decode_security_mask(svc.access.security),
                    subfunction_access,
                }
            } else {
                TestbenchCommunicationControlInfo::default()
            };

            let reset_service = tp.uds.services.iter().find(|svc| svc.sid == 0x11);
            let ecu_reset = if let Some(svc) = reset_service {
                let reset_types: Vec<TestbenchEcuResetTypeInfo> = (1u8..=63u8)
                    .filter(|sub| (svc.subfunctions & (1u64 << sub)) != 0)
                    .map(|sub| {
                        let rule = control
                            .sub
                            .iter()
                            .find(|(sid, id, _)| *sid == 0x11 && *id == u16::from(sub))
                            .map(|(_, _, acc)| *acc)
                            .unwrap_or_default();
                        let response_timing = if sub < 8 && (control.after & (1u8 << sub)) != 0 {
                            TestbenchRestartResponseTiming::AfterReset
                        } else {
                            TestbenchRestartResponseTiming::BeforeReset
                        };
                        TestbenchEcuResetTypeInfo {
                            reset_type: sub,
                            name: ecu_reset_type_name(sub),
                            response_timing,
                            sessions: decode_optional_session_mask(rule.sessions),
                            security_levels: decode_security_mask(rule.security),
                        }
                    })
                    .collect();
                TestbenchEcuResetInfo {
                    enabled: !reset_types.is_empty(),
                    reset_types,
                    sessions: decode_optional_session_mask(svc.access.sessions),
                    security_levels: decode_security_mask(svc.access.security),
                }
            } else {
                TestbenchEcuResetInfo::default()
            };

            let boot_type = match control.boot {
                4 => Some(TestbenchBootloaderType::OemBoot),
                5 => Some(TestbenchBootloaderType::SysBoot),
                _ => None,
            };
            let programming_session = if let Some(bt) = boot_type {
                let response_timing = Some(if (control.after & (1u8 << 2)) != 0 {
                    TestbenchRestartResponseTiming::AfterReset
                } else {
                    TestbenchRestartResponseTiming::BeforeReset
                });
                let sub_rule = control
                    .sub
                    .iter()
                    .find(|(sid, id, _)| *sid == 0x10 && *id == 2)
                    .map(|(_, _, acc)| *acc)
                    .unwrap_or_default();
                let svc_rule = tp
                    .uds
                    .services
                    .iter()
                    .find(|svc| svc.sid == 0x10)
                    .map(|svc| svc.access)
                    .unwrap_or_default();
                let sessions_mask = if sub_rule.sessions != 0 {
                    sub_rule.sessions
                } else {
                    svc_rule.sessions
                };
                let security_mask = if sub_rule.security != 0 {
                    sub_rule.security
                } else {
                    svc_rule.security
                };
                TestbenchProgrammingSessionInfo {
                    enabled: true,
                    boot_type: Some(bt),
                    response_timing,
                    sessions: decode_optional_session_mask(sessions_mask),
                    security_levels: decode_security_mask(security_mask),
                }
            } else {
                TestbenchProgrammingSessionInfo::default()
            };

            TestbenchDiagnosticInfo {
                channel_id,
                channel_name,
                request_can_id: tp.request_can_id,
                request_extended: tp.request_extended,
                request_fd: tp.request_fd,
                response_can_id: tp.response_can_id,
                response_extended: tp.response_extended,
                response_fd: tp.response_fd,
                rx_max_dl: tp.rx_max_dl,
                tx_dl: tp.tx_dl,
                padding_byte: tp.padding,
                p2_ms: tp.p2_ms,
                p2_star_ms: tp.p2_star_ms,
                s3_ms: tp.s3_ms,
                n_cr_ms: tp.n_cr_ms,
                buffer_bytes: tp.buffer_bytes,
                dids,
                security_levels,
                routines,
                dem,
                persistence_enabled,
                supported_services,
                planned_services: Vec::new(),
                communication_control,
                ecu_reset,
                programming_session,
            }
        });

        let mut app_periods: Vec<u32> = Vec::new();
        if let Some(composition) = &description.composition {
            for comp in &composition.components {
                for runnable in &comp.runnables {
                    if let Some(ms) = runnable.period_ms
                        && ms > 0
                    {
                        app_periods.push(ms);
                    }
                }
            }
        }
        let default_step_ms = if let Some(ms) = app_periods.into_iter().min() {
            ms.clamp(1, 1000)
        } else {
            description
                .schedule
                .entities
                .iter()
                .map(|entity| entity.period_ms)
                .filter(|&ms| ms > 0)
                .max()
                .unwrap_or(10)
                .clamp(1, 1000)
        };

        let tick_ms = description.schedule.counter_tick_ms.max(1);
        let network_management = description.mode_runtime.as_ref().and_then(|mode| {
            if mode.network.can_sm.is_empty() {
                return None;
            }
            let mut nm_channels = Vec::new();
            for mode_ch in mode.channels.iter().filter(|ch| ch.can_bus) {
                let Some(sm) = mode
                    .network
                    .can_sm
                    .iter()
                    .find(|sm| sm.network == mode_ch.channel)
                else {
                    continue;
                };
                let can_ch = description.communication_runtime.as_ref().and_then(|comm| {
                    comm.channels
                        .iter()
                        .find(|c| c.can_if_controller == mode_ch.can_if_controller)
                });
                let controller_id = can_ch.map_or(0, |c| c.controller_id);
                let channel_name = channels
                    .iter()
                    .find(|c| c.controller_id == controller_id)
                    .map(|c| c.name.clone())
                    .unwrap_or_else(|| format!("CAN{controller_id}"));
                let controllable_user = mode
                    .users
                    .iter()
                    .any(|u| u.channels == [mode_ch.channel.as_str()]);
                let can_nm = mode
                    .network
                    .can_nm
                    .iter()
                    .find(|nm| nm.channel == mode_ch.channel);
                let dem_event = sm.dem.and_then(|event_id| {
                    description
                        .dem
                        .as_ref()
                        .and_then(|dem| dem.events.iter().find(|ev| ev.id == event_id))
                });
                let dem_busoff_event_name = dem_event.map(|ev| {
                    if ev.name.is_empty() {
                        format!("Event_{}", ev.id)
                    } else {
                        ev.name.clone()
                    }
                });
                let dem_busoff_dtc_hex = dem_event
                    .filter(|ev| ev.dtc != 0)
                    .map(|ev| format!("0x{:06X}", ev.dtc));
                let nm_variant = match mode_ch.nm_variant.c_name() {
                    "COMM_NM_FULL" => "FULL",
                    "COMM_NM_PASSIVE" => "PASSIVE",
                    _ => "NONE",
                };
                let (
                    can_nm_enabled,
                    tx_can_id,
                    tx_extended,
                    rx_endpoints,
                    pdu_length,
                    node_id,
                    nid_position,
                    cbv_position,
                    node_detection_enabled,
                    msg_cycle_ms,
                    repeat_msg_ms,
                    timeout_ms,
                    wait_bus_sleep_ms,
                ) = if let Some(nm) = can_nm {
                    let tx_can_id = nm
                        .transmit
                        .as_ref()
                        .map(|ep| ep.can_id & can_id::EXTENDED_MAX);
                    let tx_extended = nm
                        .transmit
                        .as_ref()
                        .is_some_and(|ep| (ep.can_id & can_id::EXTENDED) != 0);
                    let rx_endpoints = nm
                        .receive
                        .iter()
                        .map(|ep| TestbenchNmRxEndpoint {
                            can_id: ep.can_id & can_id::EXTENDED_MAX,
                            extended: (ep.can_id & can_id::EXTENDED) != 0,
                        })
                        .collect();
                    (
                        true,
                        tx_can_id,
                        tx_extended,
                        rx_endpoints,
                        nm.length,
                        nm.node_id,
                        nm.nid.to_owned(),
                        nm.cbv.to_owned(),
                        nm.node_detection,
                        nm.cycle.saturating_mul(tick_ms),
                        nm.repeat.saturating_mul(tick_ms),
                        nm.timeout.saturating_mul(tick_ms),
                        nm.wait_sleep.saturating_mul(tick_ms),
                    )
                } else {
                    (
                        false,
                        None,
                        false,
                        Vec::new(),
                        0,
                        0,
                        "CANNM_PDU_OFF".to_owned(),
                        "CANNM_PDU_OFF".to_owned(),
                        false,
                        0,
                        0,
                        0,
                        0,
                    )
                };
                nm_channels.push(TestbenchNmChannelCatalog {
                    comm_channel_id: mode_ch.channel_handle,
                    controller_id,
                    channel_name,
                    comm_channel_name: short_name(&mode_ch.channel).to_owned(),
                    bus_type: "COMM_BUS_TYPE_CAN".to_owned(),
                    nm_variant: nm_variant.to_owned(),
                    passive_mode: mode.network.passive,
                    controllable_user,
                    can_nm_enabled,
                    tx_can_id,
                    tx_extended,
                    rx_endpoints,
                    pdu_length,
                    node_id,
                    nid_position,
                    cbv_position,
                    node_detection_enabled,
                    msg_cycle_ms,
                    repeat_msg_ms,
                    timeout_ms,
                    wait_bus_sleep_ms,
                    bor_time_l1_ms: sm.l1.saturating_mul(tick_ms),
                    bor_time_l2_ms: sm.l2.saturating_mul(tick_ms),
                    bor_counter_l1_to_l2: sm.threshold,
                    bor_tx_ensured_ms: sm.tx_ensured.saturating_mul(tick_ms),
                    dem_busoff_event_id: sm.dem,
                    dem_busoff_event_name,
                    dem_busoff_dtc_hex,
                });
            }
            nm_channels.sort_by_key(|ch| ch.comm_channel_id);
            (!nm_channels.is_empty()).then_some(TestbenchNmCatalog {
                supports_sustained_bus_off: true,
                passive_mode: mode.network.passive,
                channels: nm_channels,
            })
        });
        let mut lin_channels: Vec<super::TestbenchLinChannelCatalog> = Vec::new();
        if let Some(lin_if) = &description.lin.lin_if {
            let lin_by_id: BTreeMap<u8, &crate::integration::inspect::lin::LinChannelContract> =
                description
                    .lin
                    .lin
                    .as_ref()
                    .map(|l| l.channels.iter().map(|c| (c.id, c)).collect())
                    .unwrap_or_default();
            let linsm_by_comm: BTreeMap<
                u8,
                &crate::integration::inspect::lin::LinSMChannelContract,
            > = description
                .lin
                .lin_sm
                .as_ref()
                .map(|sm| {
                    sm.channels
                        .iter()
                        .map(|c| (c.comm_channel_handle, c))
                        .collect()
                })
                .unwrap_or_default();
            for ch in &lin_if.channels {
                let lin_drv = lin_by_id.get(&ch.lin_channel_id).copied();
                let frames = ch
                    .frames
                    .iter()
                    .map(|f| {
                        let direction = match f.direction {
                            crate::integration::inspect::lin::LinIfFrameDirection::Tx => "TX",
                            crate::integration::inspect::lin::LinIfFrameDirection::Rx => "RX",
                            crate::integration::inspect::lin::LinIfFrameDirection::Internal => {
                                "INTERNAL"
                            }
                        };
                        let kind = match f.kind {
                            crate::integration::inspect::lin::LinIfFrameKind::Unconditional => {
                                "UNCONDITIONAL"
                            }
                            crate::integration::inspect::lin::LinIfFrameKind::Mrf => "MRF",
                            crate::integration::inspect::lin::LinIfFrameKind::Srf => "SRF",
                        };
                        super::TestbenchLinFrameCatalog {
                            path: f.path.clone(),
                            name: short_name(&f.path).to_owned(),
                            frame_id: f.frame_id,
                            pid: f.pid,
                            direction: direction.to_owned(),
                            length: f.dl,
                            checksum_model: if f.enhanced_checksum {
                                "ENHANCED".to_owned()
                            } else {
                                "CLASSIC".to_owned()
                            },
                            kind: kind.to_owned(),
                            slave_response_supported: matches!(
                                f.direction,
                                crate::integration::inspect::lin::LinIfFrameDirection::Rx
                            ) || matches!(
                                f.kind,
                                crate::integration::inspect::lin::LinIfFrameKind::Srf
                            ),
                        }
                    })
                    .collect();
                let schedules = ch
                    .schedules
                    .iter()
                    .map(|s| super::TestbenchLinScheduleCatalog {
                        path: s.path.clone(),
                        name: short_name(&s.path).to_owned(),
                        handle: s.handle,
                        run_once: s.run_once,
                        entry_count: u16::try_from(s.entries.len()).unwrap_or(u16::MAX),
                    })
                    .collect();
                lin_channels.push(super::TestbenchLinChannelCatalog {
                    channel_key: format!("lin:{}", ch.path),
                    lin_if_channel_path: ch.path.clone(),
                    name: ch.short_name.clone(),
                    comm_channel_id: ch.comm_channel_handle,
                    lin_channel_id: ch.lin_channel_id,
                    baudrate: lin_drv.map_or(19_200, |d| d.baudrate),
                    main_period_ms: ch.main_period_ms,
                    wakeup_support: lin_drv.is_some_and(|d| d.wakeup_support),
                    has_trcv: ch.trcv_channel_id.is_some(),
                    schedule_request_supported: linsm_by_comm.contains_key(&ch.comm_channel_handle)
                        || !ch.schedules.is_empty(),
                    frames,
                    schedules,
                });
            }
            lin_channels.sort_by_key(|ch| ch.lin_channel_id);
        }
        let protocol_version = if network_management.is_some() || !lin_channels.is_empty() {
            "HostBatchV3".to_owned()
        } else {
            "HostBatchV2".to_owned()
        };

        let mut os_tasks: Vec<TestbenchOsTaskCatalog> = Vec::new();
        let mut entities_by_task = BTreeMap::<String, Vec<(String, u32)>>::new();
        for ent in &description.schedule.entities {
            let task_key = short_name(&ent.task).to_owned();
            entities_by_task
                .entry(task_key)
                .or_default()
                .push((ent.symbol.clone(), ent.period_ms));
        }
        if !description.schedule.os.tasks.is_empty() {
            for task in &description.schedule.os.tasks {
                let name = short_name(&task.path).to_owned();
                let mapped = entities_by_task.remove(&name).unwrap_or_default();
                let period_ms = mapped.iter().map(|(_, p)| *p).filter(|&p| p > 0).min();
                let entities: Vec<String> = mapped.into_iter().map(|(s, _)| s).collect();
                let kind = if !task.events.is_empty() || task.path == description.schedule.task {
                    "EXTENDED"
                } else {
                    "BASIC"
                };
                os_tasks.push(TestbenchOsTaskCatalog {
                    name,
                    priority: task.priority,
                    kind: kind.to_owned(),
                    period_ms,
                    entity_count: entities.len() as u32,
                    entities,
                });
            }
        } else if !description.schedule.task.is_empty() {
            let owner_name = short_name(&description.schedule.task).to_owned();
            let mapped = entities_by_task.remove(&owner_name).unwrap_or_default();
            let period_ms = mapped.iter().map(|(_, p)| *p).filter(|&p| p > 0).min();
            let entities: Vec<String> = mapped.into_iter().map(|(s, _)| s).collect();
            os_tasks.push(TestbenchOsTaskCatalog {
                name: owner_name,
                priority: description.schedule.task_priority,
                kind: "EXTENDED".to_owned(),
                period_ms,
                entity_count: entities.len() as u32,
                entities,
            });
        }
        os_tasks.sort_by(|a, b| {
            b.priority
                .cmp(&a.priority)
                .then_with(|| a.name.cmp(&b.name))
        });

        Self {
            profile: description.profile.clone(),
            protocol_version,
            default_step_ms,
            persistence_enabled,
            channels,
            frames,
            diagnostic,
            network_management,
            lin_channels,
            os_tasks,
            counter_tick_ms: tick_ms,
        }
    }

    pub fn channel_name(&self, controller_id: u8) -> String {
        self.channels
            .iter()
            .find(|ch| ch.controller_id == controller_id)
            .map(|ch| ch.name.clone())
            .unwrap_or_else(|| format!("CAN{controller_id}"))
    }

    pub fn find_frame_by_bus(
        &self,
        channel_id: u8,
        can_id_val: u32,
        extended: bool,
        direction: TestbenchDirection,
    ) -> Option<&TestbenchFrame> {
        self.frames.iter().find(|frame| {
            frame.channel_id == channel_id
                && frame.can_id == can_id_val
                && frame.extended == extended
                && frame.direction == direction
        })
    }
}
