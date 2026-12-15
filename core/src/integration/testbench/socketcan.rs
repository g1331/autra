//! Linux native `PF_CAN` / `SOCK_RAW` SocketCAN transport and cross-platform wire frame codec.
//!
//! Uses only `libc` (already a workspace dependency) — zero additional external Cargo crates.
//! The binary `struct can_frame` (16 B) and `struct canfd_frame` (72 B) encoders/decoders compile
//! and are unit-tested on all platforms so headless CI without root or `vcan0` exercises the full
//! framing logic.

use crate::LocalizedText;

/// Linux SocketCAN extended frame format flag (`CAN_EFF_FLAG`).
pub const CAN_EFF_FLAG: u32 = 0x8000_0000;
/// Linux SocketCAN remote transmission request flag (`CAN_RTR_FLAG`).
pub const CAN_RTR_FLAG: u32 = 0x4000_0000;
/// Linux SocketCAN error message frame flag (`CAN_ERR_FLAG`).
pub const CAN_ERR_FLAG: u32 = 0x2000_0000;
/// Standard 11-bit identifier mask (`CAN_SFF_MASK`).
pub const CAN_SFF_MASK: u32 = 0x0000_07FF;
/// Extended 29-bit identifier mask (`CAN_EFF_MASK`).
pub const CAN_EFF_MASK: u32 = 0x1FFF_FFFF;
/// CAN FD bitrate switch flag (`CANFD_BRS`).
pub const CANFD_BRS: u8 = 0x01;
/// CAN FD error state indicator flag (`CANFD_ESI`).
pub const CANFD_ESI: u8 = 0x02;

/// Wire size of Linux `struct can_frame`.
pub const CAN_MTU: usize = 16;
/// Wire size of Linux `struct canfd_frame`.
pub const CANFD_MTU: usize = 72;

/// One CAN / CAN FD frame exchanged over a virtual bus transport.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanBusFrame {
    pub channel_id: u8,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub brs: bool,
    pub data: Vec<u8>,
}

/// Encodes a Classical CAN frame into the 16-byte Linux `struct can_frame` layout (native endian).
pub fn encode_can_frame_bytes(frame: &CanBusFrame) -> Result<[u8; CAN_MTU], String> {
    if frame.fd {
        return Err("cannot encode CAN FD frame into 16-byte Classical can_frame".into());
    }
    if frame.data.len() > 8 {
        return Err(format!(
            "Classical CAN payload exceeds 8 bytes ({} B)",
            frame.data.len()
        ));
    }
    let max_id = if frame.extended {
        CAN_EFF_MASK
    } else {
        CAN_SFF_MASK
    };
    if frame.can_id > max_id {
        return Err(format!("CAN ID 0x{:X} out of range", frame.can_id));
    }
    let raw_id = if frame.extended {
        (frame.can_id & CAN_EFF_MASK) | CAN_EFF_FLAG
    } else {
        frame.can_id & CAN_SFF_MASK
    };
    let mut buf = [0u8; CAN_MTU];
    buf[0..4].copy_from_slice(&raw_id.to_ne_bytes());
    buf[4] = frame.data.len() as u8;
    buf[8..8 + frame.data.len()].copy_from_slice(&frame.data);
    Ok(buf)
}

/// Encodes a CAN FD (or Classical) frame into the 72-byte Linux `struct canfd_frame` layout.
pub fn encode_canfd_frame_bytes(frame: &CanBusFrame) -> Result<[u8; CANFD_MTU], String> {
    if frame.data.len() > 64 {
        return Err(format!(
            "CAN FD payload exceeds 64 bytes ({} B)",
            frame.data.len()
        ));
    }
    let max_id = if frame.extended {
        CAN_EFF_MASK
    } else {
        CAN_SFF_MASK
    };
    if frame.can_id > max_id {
        return Err(format!("CAN ID 0x{:X} out of range", frame.can_id));
    }
    let raw_id = if frame.extended {
        (frame.can_id & CAN_EFF_MASK) | CAN_EFF_FLAG
    } else {
        frame.can_id & CAN_SFF_MASK
    };
    let mut buf = [0u8; CANFD_MTU];
    buf[0..4].copy_from_slice(&raw_id.to_ne_bytes());
    buf[4] = frame.data.len() as u8;
    buf[5] = if frame.fd && frame.brs { CANFD_BRS } else { 0 };
    buf[8..8 + frame.data.len()].copy_from_slice(&frame.data);
    Ok(buf)
}

/// Decodes a raw Linux `can_frame` (16 B) or `canfd_frame` (72 B) packet into [`CanBusFrame`].
/// Returns `Ok(None)` for error/RTR frames that are ignored by the ECU ingress bridge.
pub fn decode_socketcan_packet(
    packet: &[u8],
    channel_id: u8,
) -> Result<Option<CanBusFrame>, String> {
    match packet.len() {
        CAN_MTU => {
            let mut id_bytes = [0u8; 4];
            id_bytes.copy_from_slice(&packet[0..4]);
            let raw_id = u32::from_ne_bytes(id_bytes);
            if (raw_id & (CAN_ERR_FLAG | CAN_RTR_FLAG)) != 0 {
                return Ok(None);
            }
            let extended = (raw_id & CAN_EFF_FLAG) != 0;
            let can_id = if extended {
                raw_id & CAN_EFF_MASK
            } else {
                raw_id & CAN_SFF_MASK
            };
            let dlc = usize::from(packet[4]);
            if dlc > 8 {
                return Err(format!("invalid Classical SocketCAN len {dlc}"));
            }
            Ok(Some(CanBusFrame {
                channel_id,
                can_id,
                extended,
                fd: false,
                brs: false,
                data: packet[8..8 + dlc].to_vec(),
            }))
        }
        CANFD_MTU => {
            let mut id_bytes = [0u8; 4];
            id_bytes.copy_from_slice(&packet[0..4]);
            let raw_id = u32::from_ne_bytes(id_bytes);
            if (raw_id & (CAN_ERR_FLAG | CAN_RTR_FLAG)) != 0 {
                return Ok(None);
            }
            let extended = (raw_id & CAN_EFF_FLAG) != 0;
            let can_id = if extended {
                raw_id & CAN_EFF_MASK
            } else {
                raw_id & CAN_SFF_MASK
            };
            let len = usize::from(packet[4]);
            if len > 64 {
                return Err(format!("invalid SocketCAN FD len {len}"));
            }
            let flags = packet[5];
            Ok(Some(CanBusFrame {
                channel_id,
                can_id,
                extended,
                fd: true,
                brs: (flags & CANFD_BRS) != 0,
                data: packet[8..8 + len].to_vec(),
            }))
        }
        other => Err(format!(
            "unexpected SocketCAN packet size {other} B (expected {CAN_MTU} or {CANFD_MTU})"
        )),
    }
}

/// Abstract non-blocking packet transport used by the virtual bus bridge.
pub trait CanBusTransport: Send {
    fn poll_rx(&mut self, max_frames: usize) -> Result<Vec<CanBusFrame>, String>;
    fn send_tx(&mut self, frame: &CanBusFrame) -> Result<(), String>;
    fn connected_clients(&self) -> u32 {
        1
    }
    fn endpoint_label(&self) -> String;
}

#[cfg(target_os = "linux")]
mod linux_impl {
    use super::*;
    use std::ffi::CString;
    use std::io;
    use std::mem;
    use std::os::unix::io::RawFd;

    const SOL_CAN_RAW: libc::c_int = 101;
    const CAN_RAW_FD_FRAMES: libc::c_int = 5;

    /// Native Linux `PF_CAN` / `SOCK_RAW` non-blocking SocketCAN endpoint.
    pub struct LinuxSocketCan {
        fd: RawFd,
        interface: String,
        channel_id: u8,
        fd_enabled: bool,
    }

    impl LinuxSocketCan {
        /// Opens and binds a non-blocking `PF_CAN` raw socket on `interface` (e.g. `"vcan0"`).
        pub fn open(interface: &str, channel_id: u8) -> Result<Self, LocalizedText> {
            let trimmed = interface.trim();
            if trimmed.is_empty() || trimmed.len() >= libc::IFNAMSIZ {
                return Err(crate::product_message!(
                    "backend.testbench.invalid_endpoint",
                    "endpoint" => interface
                ));
            }
            let c_iface = CString::new(trimmed).map_err(|_| {
                crate::product_message!(
                    "backend.testbench.invalid_endpoint",
                    "endpoint" => interface
                )
            })?;

            // SAFETY: `if_nametoindex` takes a valid NUL-terminated C string.
            let ifindex = unsafe { libc::if_nametoindex(c_iface.as_ptr()) };
            if ifindex == 0 {
                let err = io::Error::last_os_error();
                return Err(crate::product_message!(
                    "backend.testbench.bridge_bind_failed",
                    "endpoint" => trimmed,
                    "detail" => format!("interface not found: {err}")
                ));
            }

            // SAFETY: `socket` with standard Linux `PF_CAN` / `SOCK_RAW` constants.
            let fd = unsafe {
                libc::socket(
                    libc::PF_CAN,
                    libc::SOCK_RAW | libc::SOCK_NONBLOCK | libc::SOCK_CLOEXEC,
                    libc::CAN_RAW,
                )
            };
            if fd < 0 {
                let err = io::Error::last_os_error();
                return Err(crate::product_message!(
                    "backend.testbench.bridge_bind_failed",
                    "endpoint" => trimmed,
                    "detail" => format!("socket(PF_CAN) failed: {err}")
                ));
            }

            // Enable CAN FD frames when supported by the host interface/kernel.
            let enable_fd: libc::c_int = 1;
            // SAFETY: valid open fd and properly sized `c_int` option value.
            let fd_opt = unsafe {
                libc::setsockopt(
                    fd,
                    SOL_CAN_RAW,
                    CAN_RAW_FD_FRAMES,
                    (&raw const enable_fd).cast::<libc::c_void>(),
                    mem::size_of::<libc::c_int>() as libc::socklen_t,
                )
            };
            let fd_enabled = fd_opt == 0;

            // SAFETY: `sockaddr_can` is plain-old-data zero-initializable.
            let mut addr: libc::sockaddr_can = unsafe { mem::zeroed() };
            addr.can_family = libc::AF_CAN as libc::sa_family_t;
            addr.can_ifindex = ifindex as libc::c_int;

            // SAFETY: valid fd and `sockaddr_can` pointer with exact struct size.
            let bind_rc = unsafe {
                libc::bind(
                    fd,
                    (&raw const addr).cast::<libc::sockaddr>(),
                    mem::size_of::<libc::sockaddr_can>() as libc::socklen_t,
                )
            };
            if bind_rc < 0 {
                let err = io::Error::last_os_error();
                // SAFETY: closing the socket we just opened on error path.
                unsafe {
                    libc::close(fd);
                }
                return Err(crate::product_message!(
                    "backend.testbench.bridge_bind_failed",
                    "endpoint" => trimmed,
                    "detail" => format!("bind({trimmed}) failed: {err}")
                ));
            }

            Ok(Self {
                fd,
                interface: trimmed.to_owned(),
                channel_id,
                fd_enabled,
            })
        }

        /// Wraps an already-open non-blocking datagram fd (used in headless unit tests via `socketpair`).
        #[cfg(test)]
        pub(crate) fn from_raw_fd_for_test(
            fd: RawFd,
            interface: &str,
            channel_id: u8,
            fd_enabled: bool,
        ) -> Self {
            Self {
                fd,
                interface: interface.to_owned(),
                channel_id,
                fd_enabled,
            }
        }

        pub fn fd_enabled(&self) -> bool {
            self.fd_enabled
        }
    }

    impl Drop for LinuxSocketCan {
        fn drop(&mut self) {
            if self.fd >= 0 {
                // SAFETY: `self.fd` is exclusively owned by this `LinuxSocketCan` instance.
                unsafe {
                    libc::close(self.fd);
                }
                self.fd = -1;
            }
        }
    }

    impl CanBusTransport for LinuxSocketCan {
        fn poll_rx(&mut self, max_frames: usize) -> Result<Vec<CanBusFrame>, String> {
            let mut frames = Vec::new();
            let mut buf = [0u8; CANFD_MTU];
            while frames.len() < max_frames {
                // SAFETY: `self.fd` is a valid non-blocking socket and `buf` is 72 bytes.
                let n = unsafe {
                    libc::read(self.fd, buf.as_mut_ptr().cast::<libc::c_void>(), buf.len())
                };
                if n < 0 {
                    let err = io::Error::last_os_error();
                    if err.kind() == io::ErrorKind::WouldBlock
                        || err.kind() == io::ErrorKind::Interrupted
                    {
                        break;
                    }
                    return Err(format!("SocketCAN read({}) failed: {err}", self.interface));
                }
                if n == 0 {
                    break;
                }
                let packet = &buf[..n as usize];
                if let Some(frame) = decode_socketcan_packet(packet, self.channel_id)? {
                    frames.push(frame);
                }
            }
            Ok(frames)
        }

        fn send_tx(&mut self, frame: &CanBusFrame) -> Result<(), String> {
            if frame.fd {
                if !self.fd_enabled {
                    return Err(format!(
                        "SocketCAN interface {} does not have CAN FD enabled",
                        self.interface
                    ));
                }
                let wire = encode_canfd_frame_bytes(frame)?;
                // SAFETY: `self.fd` is valid and `wire` is `CANFD_MTU` bytes.
                let n = unsafe {
                    libc::write(self.fd, wire.as_ptr().cast::<libc::c_void>(), wire.len())
                };
                if n < 0 {
                    let err = io::Error::last_os_error();
                    return Err(format!(
                        "SocketCAN FD write({}) failed: {err}",
                        self.interface
                    ));
                }
                if (n as usize) != wire.len() {
                    return Err(format!(
                        "short SocketCAN FD write on {} ({n}/{} B)",
                        self.interface,
                        wire.len()
                    ));
                }
            } else {
                let wire = encode_can_frame_bytes(frame)?;
                // SAFETY: `self.fd` is valid and `wire` is `CAN_MTU` bytes.
                let n = unsafe {
                    libc::write(self.fd, wire.as_ptr().cast::<libc::c_void>(), wire.len())
                };
                if n < 0 {
                    let err = io::Error::last_os_error();
                    return Err(format!("SocketCAN write({}) failed: {err}", self.interface));
                }
                if (n as usize) != wire.len() {
                    return Err(format!(
                        "short SocketCAN write on {} ({n}/{} B)",
                        self.interface,
                        wire.len()
                    ));
                }
            }
            Ok(())
        }

        fn endpoint_label(&self) -> String {
            self.interface.clone()
        }
    }
}

#[cfg(target_os = "linux")]
pub use linux_impl::LinuxSocketCan;

/// Opens a native Linux SocketCAN transport or returns a localized error on non-Linux hosts.
pub fn open_socketcan_transport(
    interface: &str,
    channel_id: u8,
) -> Result<Box<dyn CanBusTransport>, LocalizedText> {
    #[cfg(target_os = "linux")]
    {
        Ok(Box::new(LinuxSocketCan::open(interface, channel_id)?))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (interface, channel_id);
        Err(crate::product_message!(
            "backend.testbench.socketcan_linux_only"
        ))
    }
}
