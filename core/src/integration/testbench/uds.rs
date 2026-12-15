use super::codec::{format_hex_spaced, round_up_wire_length};
use super::{
    TestbenchDemInfo, TestbenchDiagnosticInfo, TestbenchDtcRecord, TestbenchDtcSnapshotView,
    TestbenchFreezeFrameDid, TestbenchSnapshotDidItem, TestbenchSnapshotRecord, UdsResponseStatus,
    UdsResponseView,
};
use crate::LocalizedText;

pub(super) const DCM_SESSION_DID: u16 = 0xF186;
const DCM_BUFFER_FALLBACK: usize = 64;

/// ISO 14229-1 Negative Response Code explanations (zh-CN + en).
pub fn explain_nrc(code: u8) -> (&'static str, &'static str, &'static str) {
    match code {
        0x10 => (
            "generalReject",
            "一般拒绝：ECU 拒绝执行该诊断服务",
            "General reject: ECU rejected the diagnostic service",
        ),
        0x11 => (
            "serviceNotSupported",
            "服务不支持：当前工程未在 DcmDsdServiceTable 中启用该 UDS 服务",
            "Service not supported: this UDS service is not enabled in DcmDsdServiceTable",
        ),
        0x12 => (
            "subFunctionNotSupported",
            "子功能不支持：当前服务未配置所请求的子功能字节",
            "Sub-function not supported for this service configuration",
        ),
        0x13 => (
            "incorrectMessageLengthOrInvalidFormat",
            "报文长度或格式无效：请检查请求载荷字节数是否与配置长度一致",
            "Incorrect message length or invalid format: check payload length against configuration",
        ),
        0x14 => (
            "responseTooLong",
            "响应超长：响应数据超出当前配置的 Dcm 缓冲区上限，请收窄请求或 DTC 状态掩码",
            "Response too long: exceeds configured Dcm buffer capacity; narrow the request or DTC status mask",
        ),
        0x21 => (
            "busyRepeatRequest",
            "ECU 忙：诊断通道正处理上一条请求，请稍后重试",
            "ECU busy; repeat the request shortly",
        ),
        0x22 => (
            "conditionsNotCorrect",
            "前置条件不满足：当前 ECU 运行状态或应用回调拒绝执行该操作",
            "Conditions not correct: ECU state or application callback rejected the operation",
        ),
        0x24 => (
            "requestSequenceError",
            "请求顺序错误：请按协议顺序先发前置步骤（如 0x27 先请求 Seed 再发 Key，或 0x31 先 Start 再 Stop/Result）",
            "Request sequence error: send prerequisite step first (e.g., 0x27 Seed before Key, or 0x31 Start before Stop/Result)",
        ),
        0x25 => (
            "noResponseFromSubnetComponent",
            "子网组件无响应",
            "No response from subnet component",
        ),
        0x26 => (
            "failurePreventsExecutionOfRequestedAction",
            "内部故障阻止执行请求操作",
            "Failure prevents execution of requested action",
        ),
        0x31 => (
            "requestOutOfRange",
            "请求超出范围：目标 DID / Routine ID / DTC 组未配置，或当前会话不允许访问该对象",
            "Request out of range: DID, routine ID, or DTC group is unconfigured or unavailable in this session",
        ),
        0x33 => (
            "securityAccessDenied",
            "安全访问被拒绝：当前安全等级未解锁，请先通过 0x27 请求种子并发送有效密钥",
            "Security access denied: unlock the required security level via 0x27 first",
        ),
        0x35 => (
            "invalidKey",
            "安全密钥无效：应用校验未通过，失败计数已递增；请核对 app/ 密钥算法与 Seed 字节序",
            "Invalid security key: application verification failed and attempt counter incremented",
        ),
        0x36 => (
            "exceededNumberOfAttempts",
            "安全解锁尝试次数超限：ECU 已进入安全惩罚冷却延时，请步进仿真时钟等待冷却到期",
            "Exceeded number of security attempts: security penalty delay is now active",
        ),
        0x37 => (
            "requiredTimeDelayNotExpired",
            "安全惩罚延时未到期：请推进虚拟时钟直至冷却时间归零后再请求种子",
            "Required time delay not expired: advance ECU time until cooldown reaches zero",
        ),
        0x70 => (
            "uploadDownloadNotAccepted",
            "拒绝上传或下载请求",
            "Upload or download not accepted",
        ),
        0x71 => (
            "transferDataSuspended",
            "数据传输已暂停",
            "Transfer data suspended",
        ),
        0x72 => (
            "generalProgrammingFailure",
            "通用编程/存储失败：写入 DID 或清除非易失存储时底层返回失败",
            "General programming failure: DID write or non-volatile clear operation failed",
        ),
        0x73 => (
            "wrongBlockSequenceCounter",
            "块序号错误",
            "Wrong block sequence counter",
        ),
        0x78 => (
            "requestCorrectlyReceived-ResponsePending",
            "请求已接收，等待 ECU 异步完成（RCRRP）",
            "Request correctly received; response pending (RCRRP)",
        ),
        0x7E => (
            "subFunctionNotSupportedInActiveSession",
            "当前诊断会话不支持该子功能，请尝试切换扩展会话 (0x10 03)",
            "Sub-function not supported in active diagnostic session (try Extended Session 0x10 03)",
        ),
        0x7F => (
            "serviceNotSupportedInActiveSession",
            "当前诊断会话不支持该服务，请先切换扩展会话 (0x10 03)",
            "Service not supported in active diagnostic session (switch to Extended Session 0x10 03)",
        ),
        _ => (
            "unknownNegativeResponseCode",
            "未定义或厂商自定义负响应码",
            "Vendor-specific or unrecognized negative response code",
        ),
    }
}

pub(super) fn pad_isotp_frame(raw: &[u8], fd: bool, padding: u8) -> Result<Vec<u8>, LocalizedText> {
    let min_padded = raw.len().max(8);
    let wire_len = round_up_wire_length(fd, min_padded)?;
    let mut frame = Vec::with_capacity(wire_len);
    frame.extend_from_slice(raw);
    frame.resize(wire_len, padding);
    Ok(frame)
}

/// Encodes a raw UDS payload into ISO-TP frames (1 SF, or 1 FF + N CFs).
pub fn encode_uds_isotp_frames(
    uds_payload: &[u8],
    diag: &TestbenchDiagnosticInfo,
) -> Result<Vec<Vec<u8>>, LocalizedText> {
    if uds_payload.is_empty() {
        return Err(crate::product_message!("backend.testbench.uds_empty"));
    }
    let max_buf = usize::try_from(diag.buffer_bytes)
        .unwrap_or(DCM_BUFFER_FALLBACK)
        .max(8);
    if uds_payload.len() > max_buf {
        return Err(crate::product_message!(
            "backend.testbench.uds_too_long",
            "length" => uds_payload.len(),
            "max" => max_buf
        ));
    }

    let max_dl = usize::from(diag.rx_max_dl).max(8);
    let fd = diag.request_fd && max_dl > 8;

    // Single Frame (Classical 1-byte PCI <= 7 bytes)
    if uds_payload.len() <= 7 {
        let mut raw = Vec::with_capacity(1 + uds_payload.len());
        raw.push(uds_payload.len() as u8);
        raw.extend_from_slice(uds_payload);
        return Ok(vec![pad_isotp_frame(&raw, fd, diag.padding_byte)?]);
    }

    // CAN FD Single Frame with 2-byte escape PCI
    if fd && uds_payload.len() <= max_dl.saturating_sub(2) {
        let mut raw = Vec::with_capacity(2 + uds_payload.len());
        raw.push(0x00);
        raw.push(uds_payload.len() as u8);
        raw.extend_from_slice(uds_payload);
        return Ok(vec![pad_isotp_frame(&raw, true, diag.padding_byte)?]);
    }

    // Multi-frame: First Frame + Consecutive Frames (12-bit or 32-bit ISO 15765-2 FF length)
    let mut ff = Vec::with_capacity(max_dl);
    let ff_data_len = if uds_payload.len() <= 4095 {
        let total_len = uds_payload.len() as u16;
        ff.push(0x10 | ((total_len >> 8) as u8 & 0x0F));
        ff.push((total_len & 0xFF) as u8);
        max_dl.saturating_sub(2).min(uds_payload.len())
    } else {
        let total_len = uds_payload.len() as u32;
        ff.push(0x10);
        ff.push(0x00);
        ff.extend_from_slice(&total_len.to_be_bytes());
        max_dl.saturating_sub(6).min(uds_payload.len())
    };
    ff.extend_from_slice(&uds_payload[..ff_data_len]);
    let mut frames = vec![pad_isotp_frame(&ff, fd, diag.padding_byte)?];

    let mut offset = ff_data_len;
    let mut seq: u8 = 1;
    let cf_cap = max_dl.saturating_sub(1);
    while offset < uds_payload.len() {
        let take = cf_cap.min(uds_payload.len() - offset);
        let mut cf = Vec::with_capacity(1 + take);
        cf.push(0x20 | (seq & 0x0F));
        cf.extend_from_slice(&uds_payload[offset..offset + take]);
        frames.push(pad_isotp_frame(&cf, fd, diag.padding_byte)?);
        offset += take;
        seq = (seq + 1) & 0x0F;
    }
    Ok(frames)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum IsoTpFrame {
    Single(Vec<u8>),
    First {
        total_len: usize,
        data: Vec<u8>,
    },
    Consecutive {
        seq: u8,
        data: Vec<u8>,
    },
    FlowControl {
        status: u8,
        block_size: u8,
        st_min: u8,
    },
}

pub(super) fn decode_isotp_frame(bytes: &[u8]) -> Option<IsoTpFrame> {
    let first = *bytes.first()?;
    let pci = first >> 4;
    match pci {
        0x0 => {
            let low = usize::from(first & 0x0F);
            if low == 0 {
                let len = usize::from(*bytes.get(1)?);
                if len == 0 || bytes.len() < 2 + len {
                    return None;
                }
                Some(IsoTpFrame::Single(bytes[2..2 + len].to_vec()))
            } else {
                if bytes.len() < 1 + low {
                    return None;
                }
                Some(IsoTpFrame::Single(bytes[1..1 + low].to_vec()))
            }
        }
        0x1 => {
            let b1 = *bytes.get(1)?;
            let short_len = (usize::from(first & 0x0F) << 8) | usize::from(b1);
            if short_len == 0 {
                let len = u32::from_be_bytes([
                    *bytes.get(2)?,
                    *bytes.get(3)?,
                    *bytes.get(4)?,
                    *bytes.get(5)?,
                ]) as usize;
                Some(IsoTpFrame::First {
                    total_len: len,
                    data: bytes.get(6..)?.to_vec(),
                })
            } else {
                Some(IsoTpFrame::First {
                    total_len: short_len,
                    data: bytes.get(2..)?.to_vec(),
                })
            }
        }
        0x2 => Some(IsoTpFrame::Consecutive {
            seq: first & 0x0F,
            data: bytes.get(1..)?.to_vec(),
        }),
        0x3 => Some(IsoTpFrame::FlowControl {
            status: first & 0x0F,
            block_size: *bytes.get(1)?,
            st_min: *bytes.get(2)?,
        }),
        _ => None,
    }
}

pub fn parse_uds_response(
    request_bytes: &[u8],
    response_bytes: Option<&[u8]>,
    frame_count: u32,
) -> UdsResponseView {
    parse_uds_response_with_context(request_bytes, response_bytes, frame_count, 0, 0, None)
}

pub fn parse_uds_response_with_context(
    request_bytes: &[u8],
    response_bytes: Option<&[u8]>,
    frame_count: u32,
    epoch_ms: u64,
    rcrrp_count: u32,
    dem: Option<&TestbenchDemInfo>,
) -> UdsResponseView {
    let service_id = request_bytes.first().copied().unwrap_or(0);
    let request_hex = format_hex_spaced(request_bytes);
    let sprmib = matches!(
        service_id,
        0x10 | 0x11 | 0x19 | 0x27 | 0x28 | 0x31 | 0x3E | 0x85
    ) && request_bytes.get(1).is_some_and(|sub| (sub & 0x80) != 0);

    let Some(resp) = response_bytes else {
        let suppressed_session = if sprmib && service_id == 0x10 {
            request_bytes.get(1).map(|sub| sub & 0x7F)
        } else {
            None
        };
        let suppressed_bootloader_ready = (suppressed_session == Some(0x02)).then_some(true);
        let suppressed_comm_control_type = if sprmib && service_id == 0x28 {
            request_bytes.get(1).map(|sub| sub & 0x7F)
        } else {
            None
        };
        let suppressed_comm_control_comm_type = if sprmib && service_id == 0x28 {
            request_bytes.get(2).map(|b| b & 0x0F)
        } else {
            None
        };
        let suppressed_comm_control_subnet = if sprmib && service_id == 0x28 {
            request_bytes.get(2).map(|b| b >> 4)
        } else {
            None
        };
        let suppressed_ecu_reset_type = if sprmib && service_id == 0x11 {
            request_bytes.get(1).map(|sub| sub & 0x7F)
        } else {
            None
        };
        let suppressed_dtc_setting = if sprmib && service_id == 0x85 {
            request_bytes.get(1).and_then(|sub| match sub & 0x7F {
                0x01 => Some(true),
                0x02 => Some(false),
                _ => None,
            })
        } else {
            None
        };
        let suppressed_unlocked_level = if sprmib && service_id == 0x27 {
            request_bytes.get(1).and_then(|sub| {
                let clean = sub & 0x7F;
                if clean > 0 && (clean & 1) == 0 {
                    Some(clean / 2)
                } else {
                    None
                }
            })
        } else {
            None
        };
        return UdsResponseView {
            epoch_ms,
            request_hex,
            response_hex: None,
            status: if sprmib {
                UdsResponseStatus::Suppressed
            } else {
                UdsResponseStatus::NoResponse
            },
            service_id,
            response_sid: None,
            did: None,
            did_hex: None,
            did_data_hex: None,
            did_decoded_u32: None,
            session_id: suppressed_session,
            p2_ms: None,
            p2_star_ms: None,
            routine_id_hex: None,
            routine_subfunction: None,
            routine_status_hex: None,
            security_seed_level: None,
            security_seed_hex: None,
            security_unlocked_level: suppressed_unlocked_level,
            dtc_subfunction: None,
            dtc_status_availability_mask: None,
            dtc_count: None,
            dtc_records: Vec::new(),
            dtc_snapshot: None,
            dtc_setting_on: suppressed_dtc_setting,
            comm_control_type: suppressed_comm_control_type,
            comm_control_comm_type: suppressed_comm_control_comm_type,
            comm_control_subnet: suppressed_comm_control_subnet,
            ecu_reset_type: suppressed_ecu_reset_type,
            power_down_time: None,
            bootloader_handoff_ready: suppressed_bootloader_ready,
            rcrrp_count,
            nrc_code: None,
            nrc_name: None,
            nrc_description_zh: None,
            nrc_description_en: None,
            frame_count,
        };
    };

    let response_hex = Some(format_hex_spaced(resp));
    let response_sid = resp.first().copied();

    if response_sid == Some(0x7F) && resp.len() >= 3 {
        let nrc = resp[2];
        let (name, zh, en) = explain_nrc(nrc);
        return UdsResponseView {
            epoch_ms,
            request_hex,
            response_hex,
            status: UdsResponseStatus::Negative,
            service_id: resp[1],
            response_sid,
            did: None,
            did_hex: None,
            did_data_hex: None,
            did_decoded_u32: None,
            session_id: None,
            p2_ms: None,
            p2_star_ms: None,
            routine_id_hex: None,
            routine_subfunction: None,
            routine_status_hex: None,
            security_seed_level: None,
            security_seed_hex: None,
            security_unlocked_level: None,
            dtc_subfunction: None,
            dtc_status_availability_mask: None,
            dtc_count: None,
            dtc_records: Vec::new(),
            dtc_snapshot: None,
            dtc_setting_on: None,
            comm_control_type: None,
            comm_control_comm_type: None,
            comm_control_subnet: None,
            ecu_reset_type: None,
            power_down_time: None,
            bootloader_handoff_ready: None,
            rcrrp_count,
            nrc_code: Some(nrc),
            nrc_name: Some(name.into()),
            nrc_description_zh: Some(zh.into()),
            nrc_description_en: Some(en.into()),
            frame_count,
        };
    }

    let mut did = None;
    let mut did_hex = None;
    let mut did_data_hex = None;
    let mut did_decoded_u32 = None;
    let mut session_id = None;
    let mut p2_ms = None;
    let mut p2_star_ms = None;
    let mut routine_id_hex = None;
    let mut routine_subfunction = None;
    let mut routine_status_hex = None;
    let mut security_seed_level = None;
    let mut security_seed_hex = None;
    let mut security_unlocked_level = None;
    let mut dtc_subfunction = None;
    let mut dtc_status_availability_mask = None;
    let mut dtc_count = None;
    let mut dtc_records = Vec::new();
    let mut dtc_snapshot = None;
    let mut dtc_setting_on = None;
    let mut comm_control_type = None;
    let mut comm_control_comm_type = None;
    let mut comm_control_subnet = None;
    let mut ecu_reset_type = None;
    let mut power_down_time = None;
    let mut bootloader_handoff_ready = None;

    match response_sid {
        Some(0x50) if resp.len() >= 2 => {
            session_id = Some(resp[1]);
            if resp[1] == 0x02 {
                bootloader_handoff_ready = Some(true);
            }
            if resp.len() >= 6 {
                p2_ms = Some(u16::from_be_bytes([resp[2], resp[3]]));
                p2_star_ms = Some(u32::from(u16::from_be_bytes([resp[4], resp[5]])) * 10);
            }
        }
        Some(0x51) if resp.len() >= 2 => {
            ecu_reset_type = Some(resp[1]);
            power_down_time = resp.get(2).copied();
        }
        Some(0x68) if resp.len() >= 2 => {
            comm_control_type = Some(resp[1]);
            if request_bytes.first() == Some(&0x28) && request_bytes.len() >= 3 {
                comm_control_comm_type = Some(request_bytes[2] & 0x0F);
                comm_control_subnet = Some(request_bytes[2] >> 4);
            }
        }
        Some(0x62) if resp.len() >= 3 => {
            let parsed_did = u16::from_be_bytes([resp[1], resp[2]]);
            did = Some(parsed_did);
            did_hex = Some(format!("0x{parsed_did:04X}"));
            let data = &resp[3..];
            did_data_hex = Some(format_hex_spaced(data));
            if parsed_did == DCM_SESSION_DID && !data.is_empty() {
                session_id = Some(data[0]);
            }
            if data.len() == 4 {
                did_decoded_u32 = Some(u32::from_be_bytes([data[0], data[1], data[2], data[3]]));
            }
        }
        Some(0x6E) if resp.len() >= 3 => {
            let parsed_did = u16::from_be_bytes([resp[1], resp[2]]);
            did = Some(parsed_did);
            did_hex = Some(format!("0x{parsed_did:04X}"));
        }
        Some(0x67) if resp.len() >= 2 => {
            let sub = resp[1];
            if (sub & 1) == 1 {
                security_seed_level = Some(sub.div_ceil(2));
                security_seed_hex = Some(format_hex_spaced(&resp[2..]));
            } else if sub > 0 {
                security_unlocked_level = Some(sub / 2);
            }
        }
        Some(0x71) if resp.len() >= 4 => {
            routine_subfunction = Some(resp[1]);
            let rid = u16::from_be_bytes([resp[2], resp[3]]);
            routine_id_hex = Some(format!("0x{rid:04X}"));
            if resp.len() > 4 {
                routine_status_hex = Some(format_hex_spaced(&resp[4..]));
            }
        }
        Some(0x59) if resp.len() >= 3 => {
            let sub = resp[1];
            dtc_subfunction = Some(sub);
            match sub {
                0x01 if resp.len() >= 6 => {
                    dtc_status_availability_mask = Some(resp[2]);
                    dtc_count = Some(u16::from_be_bytes([resp[4], resp[5]]));
                }
                0x02 | 0x0A => {
                    dtc_status_availability_mask = Some(resp[2]);
                    for chunk in resp[3..].as_chunks::<4>().0 {
                        let dtc = (u32::from(chunk[0]) << 16)
                            | (u32::from(chunk[1]) << 8)
                            | u32::from(chunk[2]);
                        let status_byte = chunk[3];
                        let event_name = dem.and_then(|info| {
                            info.events
                                .iter()
                                .find(|ev| ev.dtc == dtc)
                                .map(|ev| ev.name.clone())
                        });
                        dtc_records.push(TestbenchDtcRecord {
                            dtc,
                            dtc_hex: format!("0x{dtc:06X}"),
                            status_byte,
                            event_name,
                        });
                    }
                    dtc_count = Some(dtc_records.len() as u16);
                }
                0x04 if resp.len() >= 6 => {
                    dtc_snapshot = Some(parse_dtc_snapshot_response(request_bytes, resp, dem));
                }
                _ => {}
            }
        }
        Some(0xC5) if resp.len() >= 2 => {
            dtc_setting_on = match resp[1] {
                0x01 => Some(true),
                0x02 => Some(false),
                _ => None,
            };
        }
        _ => {}
    }

    UdsResponseView {
        epoch_ms,
        request_hex,
        response_hex,
        status: UdsResponseStatus::Positive,
        service_id,
        response_sid,
        did,
        did_hex,
        did_data_hex,
        did_decoded_u32,
        session_id,
        p2_ms,
        p2_star_ms,
        routine_id_hex,
        routine_subfunction,
        routine_status_hex,
        security_seed_level,
        security_seed_hex,
        security_unlocked_level,
        dtc_subfunction,
        dtc_status_availability_mask,
        dtc_count,
        dtc_records,
        dtc_snapshot,
        dtc_setting_on,
        comm_control_type,
        comm_control_comm_type,
        comm_control_subnet,
        ecu_reset_type,
        power_down_time,
        bootloader_handoff_ready,
        rcrrp_count,
        nrc_code: None,
        nrc_name: None,
        nrc_description_zh: None,
        nrc_description_en: None,
        frame_count,
    }
}

fn decode_snapshot_did_u32(data: &[u8]) -> Option<u32> {
    match data.len() {
        1 => Some(u32::from(data[0])),
        2 => Some(u32::from(u16::from_be_bytes([data[0], data[1]]))),
        4 => Some(u32::from_be_bytes([data[0], data[1], data[2], data[3]])),
        _ => None,
    }
}

fn resolve_snapshot_did<'a>(
    did: u16,
    matched_event: Option<&'a super::TestbenchDemEvent>,
    dem: Option<&'a TestbenchDemInfo>,
) -> Option<&'a TestbenchFreezeFrameDid> {
    if let Some(ev) = matched_event
        && let Some(found) = ev.freeze_frame_dids.iter().find(|entry| entry.did == did)
    {
        return Some(found);
    }
    dem.and_then(|info| {
        info.events
            .iter()
            .flat_map(|ev| ev.freeze_frame_dids.iter())
            .find(|entry| entry.did == did)
    })
}

/// Parses an ISO 14229-1 UDS `0x59 04` positive response:
/// `59 04 [DTC 3B] [Status 1B] ([RecordNum 1B] [DidCount 1B] ([DID 2B] [Data NB])*)*`.
pub(super) fn parse_dtc_snapshot_response(
    request_bytes: &[u8],
    resp: &[u8],
    dem: Option<&TestbenchDemInfo>,
) -> TestbenchDtcSnapshotView {
    let dtc = (u32::from(resp[2]) << 16) | (u32::from(resp[3]) << 8) | u32::from(resp[4]);
    let status_byte = resp[5];
    let matched_event = dem.and_then(|info| info.events.iter().find(|ev| ev.dtc == dtc));
    let event_name = matched_event.map(|ev| ev.name.clone());
    let requested_record_number = (request_bytes.len() >= 6
        && request_bytes.first() == Some(&0x19)
        && request_bytes.get(1).is_some_and(|sub| (sub & 0x7F) == 0x04))
    .then(|| request_bytes[5]);

    let mut records = Vec::new();
    let mut parse_error = None;
    let mut cursor = 6usize;

    while cursor < resp.len() {
        if cursor + 2 > resp.len() {
            parse_error = Some("truncated_record_header".into());
            break;
        }
        let record_number = resp[cursor];
        let did_count = resp[cursor + 1];
        cursor += 2;

        let mut dids = Vec::with_capacity(usize::from(did_count));
        let mut failed = false;
        for idx in 0..usize::from(did_count) {
            if cursor + 2 > resp.len() {
                parse_error = Some("truncated_did_header".into());
                failed = true;
                break;
            }
            let did = u16::from_be_bytes([resp[cursor], resp[cursor + 1]]);
            cursor += 2;
            let meta = resolve_snapshot_did(did, matched_event, dem);
            let data_len = match meta {
                Some(entry) => usize::from(entry.byte_length),
                None if idx + 1 == usize::from(did_count) => resp.len().saturating_sub(cursor),
                None => {
                    parse_error = Some(format!("unknown_did_length:0x{did:04X}"));
                    failed = true;
                    break;
                }
            };
            if cursor + data_len > resp.len() {
                parse_error = Some(format!("truncated_did_data:0x{did:04X}"));
                failed = true;
                break;
            }
            let slice = &resp[cursor..cursor + data_len];
            cursor += data_len;
            dids.push(TestbenchSnapshotDidItem {
                did,
                did_hex: format!("0x{did:04X}"),
                name: meta.map(|entry| entry.name.clone()),
                data_hex: format_hex_spaced(slice),
                byte_length: data_len as u16,
                decoded_u32: decode_snapshot_did_u32(slice),
            });
        }
        records.push(TestbenchSnapshotRecord {
            record_number,
            record_hex: format!("0x{record_number:02X}"),
            did_count,
            dids,
        });
        if failed {
            break;
        }
    }

    TestbenchDtcSnapshotView {
        dtc,
        dtc_hex: format!("0x{dtc:06X}"),
        status_byte,
        event_name,
        requested_record_number,
        records,
        parse_error,
    }
}
