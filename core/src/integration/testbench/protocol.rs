use super::codec::parse_hex_bytes;
use super::{
    TestbenchCatalog, TestbenchChannelMode, TestbenchDiagnosticInfo, TestbenchDirection,
    VirtualEcuCanRequest,
};
use std::collections::BTreeMap;

impl TestbenchChannelMode {
    pub(super) fn as_protocol_str(self) -> &'static str {
        match self {
            Self::Started => "STARTED",
            Self::Stopped => "STOPPED",
            Self::Offline => "OFFLINE",
            Self::BusOff => "BUS_OFF",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchOutRecord {
    pub epoch: u64,
    pub sequence: u64,
    pub ticket: u64,
    pub pdu: u32,
    pub channel: u8,
    pub extended: bool,
    pub fd: bool,
    pub id: u32,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchReceipt {
    pub ok: bool,
    pub batch: u64,
    pub epoch: u64,
    pub sequence: u64,
    pub status: u32,
    pub input_status: u32,
    pub transport_status: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchReject {
    pub status: u32,
    pub epoch: u64,
    pub sequence: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostBatchProtocolVersion {
    V2,
    V3,
}

impl HostBatchProtocolVersion {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::V2 => "HostBatchV2",
            Self::V3 => "HostBatchV3",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBatchNmStateRecord {
    pub epoch: u64,
    pub batch: u64,
    pub channel: u8,
    pub controller: u8,
    pub comm_state: u8,
    pub comm_mode: u8,
    pub cansm: u8,
    pub cannm: u8,
    pub bor_count: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostBatchLine {
    Ready(HostBatchProtocolVersion),
    ProtocolOk(HostBatchProtocolVersion),
    NmState(HostBatchNmStateRecord),
    Out(HostBatchOutRecord),
    Commit(HostBatchReceipt),
    Reject(HostBatchReject),
    Other(String),
}

fn parse_kv_pairs(rest: &str) -> BTreeMap<&str, &str> {
    let mut map = BTreeMap::new();
    for part in rest.split_ascii_whitespace() {
        if let Some((k, v)) = part.split_once('=') {
            map.insert(k, v);
        }
    }
    map
}

pub fn parse_host_batch_line(line: &str) -> HostBatchLine {
    let trimmed = line.trim();
    match trimmed {
        "READY HostBatchV2" => return HostBatchLine::Ready(HostBatchProtocolVersion::V2),
        "READY HostBatchV3" => return HostBatchLine::Ready(HostBatchProtocolVersion::V3),
        "PROTOCOL_OK HostBatchV2" => {
            return HostBatchLine::ProtocolOk(HostBatchProtocolVersion::V2);
        }
        "PROTOCOL_OK HostBatchV3" => {
            return HostBatchLine::ProtocolOk(HostBatchProtocolVersion::V3);
        }
        _ => {}
    }
    if let Some(rest) = trimmed.strip_prefix("NM_STATE ") {
        let kv = parse_kv_pairs(rest);
        if let (
            Some(epoch),
            Some(batch),
            Some(channel),
            Some(controller),
            Some(comm_state),
            Some(comm_mode),
            Some(cansm),
            Some(cannm),
            Some(bor_count),
        ) = (
            kv.get("epoch").and_then(|v| v.parse().ok()),
            kv.get("batch").and_then(|v| v.parse().ok()),
            kv.get("channel").and_then(|v| v.parse().ok()),
            kv.get("controller").and_then(|v| v.parse().ok()),
            kv.get("comm_state").and_then(|v| v.parse().ok()),
            kv.get("comm_mode").and_then(|v| v.parse().ok()),
            kv.get("cansm").and_then(|v| v.parse().ok()),
            kv.get("cannm").and_then(|v| v.parse().ok()),
            kv.get("bor_count").and_then(|v| v.parse().ok()),
        ) {
            return HostBatchLine::NmState(HostBatchNmStateRecord {
                epoch,
                batch,
                channel,
                controller,
                comm_state,
                comm_mode,
                cansm,
                cannm,
                bor_count,
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("OUT ") {
        let kv = parse_kv_pairs(rest);
        if let (
            Some(epoch),
            Some(sequence),
            Some(ticket),
            Some(pdu),
            Some(channel),
            Some(format),
            Some(fd),
            Some(id),
            Some(data_raw),
        ) = (
            kv.get("epoch").and_then(|v| v.parse().ok()),
            kv.get("sequence").and_then(|v| v.parse().ok()),
            kv.get("ticket").and_then(|v| v.parse().ok()),
            kv.get("pdu").and_then(|v| v.parse().ok()),
            kv.get("channel").and_then(|v| v.parse().ok()),
            kv.get("format"),
            kv.get("fd"),
            kv.get("id").and_then(|v| v.parse().ok()),
            kv.get("data"),
        ) && let Ok(data) = parse_hex_bytes(data_raw)
        {
            return HostBatchLine::Out(HostBatchOutRecord {
                epoch,
                sequence,
                ticket,
                pdu,
                channel,
                extended: *format == "EXTENDED",
                fd: *fd == "1",
                id,
                data,
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("COMMIT_OK ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Commit(HostBatchReceipt {
            ok: true,
            batch: kv.get("batch").and_then(|v| v.parse().ok()).unwrap_or(0),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(0),
            input_status: kv
                .get("input_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            transport_status: kv
                .get("transport_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
        });
    }
    if let Some(rest) = trimmed.strip_prefix("COMMIT_ERROR ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Commit(HostBatchReceipt {
            ok: false,
            batch: kv.get("batch").and_then(|v| v.parse().ok()).unwrap_or(0),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(1),
            input_status: kv
                .get("input_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            transport_status: kv
                .get("transport_status")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
        });
    }
    if let Some(rest) = trimmed.strip_prefix("REJECT ") {
        let kv = parse_kv_pairs(rest);
        return HostBatchLine::Reject(HostBatchReject {
            status: kv.get("status").and_then(|v| v.parse().ok()).unwrap_or(1),
            epoch: kv.get("epoch").and_then(|v| v.parse().ok()).unwrap_or(0),
            sequence: kv.get("sequence").and_then(|v| v.parse().ok()).unwrap_or(0),
        });
    }
    HostBatchLine::Other(trimmed.to_owned())
}

fn os_status_name(status: u32) -> &'static str {
    match status {
        0 => "E_OK",
        1 => "E_OS_ACCESS",
        2 => "E_OS_CALLEVEL",
        3 => "E_OS_ID",
        4 => "E_OS_LIMIT",
        5 => "E_OS_NOFUNC",
        6 => "E_OS_RESOURCE",
        7 => "E_OS_STATE",
        8 => "E_OS_VALUE",
        9 => "E_OS_DISABLEDINT",
        10 => "E_OS_ILLEGAL_ADDRESS",
        _ => "E_OS_UNKNOWN",
    }
}

fn ecu_status_label(status: u32) -> &'static str {
    match status {
        0 => "OK",
        1 => "ECU_ERR_CONFIG",
        2 => "ECU_ERR_SIGNAL_ID",
        3 => "ECU_ERR_SIGNAL_VALUE",
        4 => "ECU_ERR_DIRECTION (frame direction mismatch)",
        5 => "ECU_ERR_FRAME_ID (unknown or invalid CAN ID)",
        6 => "ECU_ERR_FRAME_DLC (payload length mismatch)",
        7 => "ECU_ERR_CONTROLLER (controller stopped / offline / bus-off)",
        8 => "ECU_ERR_TIME (clock limit)",
        9 => "ECU_ERR_TP_SEQUENCE (ISO-TP sequence error)",
        10 => "ECU_ERR_TP_TIMEOUT (ISO-TP timeout)",
        11 => "ECU_ERR_TP_LENGTH (ISO-TP payload length error)",
        12 => "ECU_ERR_TP_FLOW (ISO-TP flow control error)",
        13 => "ECU_ERR_TP_BUSY (ISO-TP channel busy)",
        14 => "ECU_ERR_IO",
        15 => "ECU_ERR_NVM",
        16 => "ECU_ERR_CAN_BUSY (controller Tx queue full)",
        _ => "ECU_ERR_INTERNAL",
    }
}

fn format_can_id_short(can_id_val: u32, extended: bool) -> String {
    if extended {
        format!("0x{can_id_val:08X}")
    } else {
        format!("0x{can_id_val:03X}")
    }
}

pub(super) fn format_rejection(
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    if let Some(rej) = reject {
        return Some(format!(
            "REJECT {} (status={}, epoch={}, sequence={})",
            os_status_name(rej.status),
            rej.status,
            rej.epoch,
            rej.sequence
        ));
    }
    if let Some(rec) = receipt
        && !rec.ok
    {
        let mut details = Vec::new();
        if rec.input_status != 0 {
            details.push(format!(
                "input={} ({})",
                rec.input_status,
                ecu_status_label(rec.input_status)
            ));
        }
        if rec.transport_status != 0 {
            details.push(format!(
                "transport={} ({})",
                rec.transport_status,
                ecu_status_label(rec.transport_status)
            ));
        }
        let detail_text = if details.is_empty() {
            os_status_name(rec.status).to_owned()
        } else {
            details.join(", ")
        };
        return Some(format!(
            "COMMIT_ERROR {} (status={}, epoch={})",
            detail_text, rec.status, rec.epoch
        ));
    }
    None
}

pub(crate) fn describe_can_rejection(
    catalog: &TestbenchCatalog,
    channel_modes: &BTreeMap<u8, TestbenchChannelMode>,
    request: &VirtualEcuCanRequest,
    payload_len: usize,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let channel_name = catalog.channel_name(request.channel_id);
    let id_label = format_can_id_short(request.can_id, request.extended);
    let kind_label = if request.fd {
        "CAN FD"
    } else {
        "Classical CAN"
    };

    let channel_info = catalog
        .channels
        .iter()
        .find(|ch| ch.controller_id == request.channel_id);
    let mode = channel_modes
        .get(&request.channel_id)
        .copied()
        .unwrap_or(TestbenchChannelMode::Started);

    let reason = if channel_info.is_none() {
        let available: Vec<String> = catalog
            .channels
            .iter()
            .map(|ch| format!("{} (id={})", ch.name, ch.controller_id))
            .collect();
        format!(
            "Channel {channel_name} (controller {}) is not configured in this ECU (available: {}).",
            request.channel_id,
            available.join(", ")
        )
    } else if request.fd && !channel_info.is_some_and(|ch| ch.fd_enabled) {
        format!(
            "Channel {channel_name} is configured for Classical CAN only (no CAN FD data bitrate) and rejects CAN FD frame {id_label} ({payload_len} B). Switch to Classical CAN (<= 8 B) or target a CAN FD channel."
        )
    } else if mode != TestbenchChannelMode::Started {
        format!(
            "Channel {channel_name} controller is in {} mode and cannot accept Rx frame {id_label}. Switch {channel_name} back to STARTED first.",
            mode.as_protocol_str()
        )
    } else {
        let rx_match = catalog.find_frame_by_bus(
            request.channel_id,
            request.can_id,
            request.extended,
            TestbenchDirection::Rx,
        );
        let tx_match = catalog.find_frame_by_bus(
            request.channel_id,
            request.can_id,
            request.extended,
            TestbenchDirection::Tx,
        );
        if let Some(frame) = rx_match {
            if request.fd && !frame.fd && !frame.accepts_fd {
                format!(
                    "Configured Rx frame {} ({id_label}) on {channel_name} only accepts Classical CAN, not CAN FD.",
                    frame.name
                )
            } else if (!request.fd && payload_len != usize::from(frame.dlc))
                || (request.fd && payload_len < usize::from(frame.dlc))
            {
                format!(
                    "Configured Rx frame {} ({id_label}) on {channel_name} requires {} B payload, but received {payload_len} B.",
                    frame.name, frame.dlc
                )
            } else {
                format!(
                    "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B) for {}.",
                    frame.name
                )
            }
        } else if let Some(frame) = tx_match {
            format!(
                "CAN ID {id_label} on {channel_name} belongs to ECU Tx frame {} and cannot be injected as Rx.",
                frame.name
            )
        } else if let Some(rec) = receipt
            && rec.input_status != 0
        {
            format!(
                "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B): {}.",
                ecu_status_label(rec.input_status)
            )
        } else {
            format!(
                "Channel {channel_name} rejected {kind_label} frame {id_label} ({payload_len} B): check channel capability, frame format, and payload DLC."
            )
        }
    };

    Some(format!("{reason} [{raw}]"))
}

pub(super) fn describe_mode_rejection(
    catalog: &TestbenchCatalog,
    channel_id: u8,
    mode: TestbenchChannelMode,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let channel_name = catalog.channel_name(channel_id);
    Some(format!(
        "Channel {channel_name} rejected controller mode change to {}. [{raw}]",
        mode.as_protocol_str()
    ))
}

pub(super) fn describe_uds_rejection(
    diag: &TestbenchDiagnosticInfo,
    channel_modes: &BTreeMap<u8, TestbenchChannelMode>,
    receipt: Option<&HostBatchReceipt>,
    reject: Option<&HostBatchReject>,
) -> Option<String> {
    let raw = format_rejection(receipt, reject)?;
    let mode = channel_modes
        .get(&diag.channel_id)
        .copied()
        .unwrap_or(TestbenchChannelMode::Started);
    let id_label = format_can_id_short(diag.request_can_id, diag.request_extended);
    let reason = if mode != TestbenchChannelMode::Started {
        format!(
            "Diagnostic channel {} is in {} mode and rejected UDS request on {id_label}. Switch {} to STARTED first.",
            diag.channel_name,
            mode.as_protocol_str(),
            diag.channel_name
        )
    } else {
        format!(
            "Diagnostic channel {} rejected UDS request on {id_label}.",
            diag.channel_name
        )
    };
    Some(format!("{reason} [{raw}]"))
}
