use super::codec::{format_hex_spaced, round_up_wire_length};
use super::{TestbenchDiagnosticInfo, UdsResponseStatus, UdsResponseView};
use crate::LocalizedText;

pub(super) const DCM_SESSION_DID: u16 = 0xF186;
const DCM_BUFFER_MAX: usize = 256;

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
            "服务不支持：当前 ECU 固件未启用该 UDS 服务（M2 扩展服务尚未启用）",
            "Service not supported by this ECU configuration",
        ),
        0x12 => (
            "subFunctionNotSupported",
            "子功能不支持：该服务不支持所请求的子功能字节",
            "Sub-function not supported for this service",
        ),
        0x13 => (
            "incorrectMessageLengthOrInvalidFormat",
            "报文长度或格式无效：请检查请求字节数与参数格式",
            "Incorrect message length or invalid format",
        ),
        0x14 => (
            "responseTooLong",
            "响应超长：响应数据超出配置的诊断缓冲区大小",
            "Response exceeds configured diagnostic buffer size",
        ),
        0x21 => (
            "busyRepeatRequest",
            "ECU 忙：请稍后重试当前诊断请求",
            "ECU busy; repeat the request",
        ),
        0x22 => (
            "conditionsNotCorrect",
            "前置条件不满足：当前 ECU 状态不允许执行该服务",
            "Conditions not correct for this operation",
        ),
        0x24 => (
            "requestSequenceError",
            "请求顺序错误：未按规定流程先后发送前置请求",
            "Request sequence error",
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
            "请求超出范围：目标 DID 未配置或参数超出允许区间",
            "Request out of range: DID not configured or parameter out of bounds",
        ),
        0x33 => (
            "securityAccessDenied",
            "安全访问被拒绝：需先通过 0x27 安全解锁（M2 规划能力）",
            "Security access denied",
        ),
        0x35 => ("invalidKey", "安全密钥无效", "Invalid security key"),
        0x36 => (
            "exceededNumberOfAttempts",
            "安全解锁尝试次数超限",
            "Exceeded number of security attempts",
        ),
        0x37 => (
            "requiredTimeDelayNotExpired",
            "安全惩罚延时未到期",
            "Required time delay not expired",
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
            "通用编程失败",
            "General programming failure",
        ),
        0x73 => (
            "wrongBlockSequenceCounter",
            "块序号错误",
            "Wrong block sequence counter",
        ),
        0x78 => (
            "requestCorrectlyReceived-ResponsePending",
            "请求已接收，等待 ECU 响应（Response Pending）",
            "Request received; response pending",
        ),
        0x7E => (
            "subFunctionNotSupportedInActiveSession",
            "当前诊断会话不支持该子功能（请尝试切换扩展会话 0x10 03）",
            "Sub-function not supported in active diagnostic session",
        ),
        0x7F => (
            "serviceNotSupportedInActiveSession",
            "当前诊断会话不支持该服务（请尝试切换扩展会话 0x10 03）",
            "Service not supported in active diagnostic session",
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
        .unwrap_or(DCM_BUFFER_MAX)
        .min(DCM_BUFFER_MAX);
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

    // Multi-frame: First Frame + Consecutive Frames
    let ff_data_len = max_dl.saturating_sub(2).min(uds_payload.len());
    let total_len = uds_payload.len() as u16;
    let mut ff = Vec::with_capacity(max_dl);
    ff.push(0x10 | ((total_len >> 8) as u8 & 0x0F));
    ff.push((total_len & 0xFF) as u8);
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
    let service_id = request_bytes.first().copied().unwrap_or(0);
    let request_hex = format_hex_spaced(request_bytes);
    let sprmib = matches!(service_id, 0x10 | 0x3E)
        && request_bytes.get(1).is_some_and(|sub| (sub & 0x80) != 0);

    let Some(resp) = response_bytes else {
        return UdsResponseView {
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
            session_id: None,
            p2_ms: None,
            p2_star_ms: None,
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

    match response_sid {
        Some(0x50) if resp.len() >= 2 => {
            session_id = Some(resp[1]);
            if resp.len() >= 6 {
                p2_ms = Some(u16::from_be_bytes([resp[2], resp[3]]));
                p2_star_ms = Some(u32::from(u16::from_be_bytes([resp[4], resp[5]])) * 10);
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
        _ => {}
    }

    UdsResponseView {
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
        nrc_code: None,
        nrc_name: None,
        nrc_description_zh: None,
        nrc_description_en: None,
        frame_count,
    }
}
