use super::super::{PlanDescription, SignalChannel, can_id};
use super::codec::signal_value_bounds;
use super::uds::DCM_SESSION_DID;
use super::{
    TestbenchCatalog, TestbenchChannel, TestbenchDiagnosticInfo, TestbenchDid, TestbenchDirection,
    TestbenchFrame, TestbenchSignal,
};
use std::collections::BTreeMap;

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
                gateway_target_channel: gw_target.map(|(ch, _)| ch),
                gateway_target_can_id: gw_target.map(|(_, id)| id),
                signals: Vec::new(),
            });
            let signed = is_signed_native_type(&sig.native_type);
            let (min_value, max_value) = signal_value_bounds(sig.bit_length, signed);
            entry.signals.push(TestbenchSignal {
                id: sig.com_signal.clone(),
                name: short_name(&sig.signal).to_owned(),
                com_signal_path: sig.com_signal.clone(),
                frame_path: sig.frame.clone(),
                start_bit: sig.start_bit,
                bit_length: sig.bit_length,
                big_endian: sig.big_endian,
                signed,
                native_type: sig.native_type.clone(),
                initial_value: sig.initial_value,
                min_value,
                max_value,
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

        let diagnostic = description.diagnostic_transport.as_ref().map(|tp| {
            let (channel_id, channel_name) = channel_id_by_physical
                .get(&tp.physical_channel)
                .cloned()
                .unwrap_or_else(|| (channels[0].controller_id, channels[0].name.clone()));
            let mut dids = Vec::new();
            if let Some(diag) = &description.diagnostic {
                dids.push(TestbenchDid {
                    did: diag.did,
                    hex: format!("0x{:04X}", diag.did),
                    name: short_name(&diag.did_object).to_owned(),
                    built_in: false,
                    sessions: diag.sessions.clone(),
                });
            }
            dids.push(TestbenchDid {
                did: DCM_SESSION_DID,
                hex: format!("0x{DCM_SESSION_DID:04X}"),
                name: "ActiveDiagnosticSession".into(),
                built_in: true,
                sessions: vec![0x01, 0x03],
            });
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
                supported_services: vec![0x10, 0x3E, 0x22],
                planned_services: vec![0x2E, 0x27, 0x31, 0x19, 0x14],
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

        Self {
            profile: description.profile.clone(),
            default_step_ms,
            channels,
            frames,
            diagnostic,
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
