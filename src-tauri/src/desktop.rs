use crate::workbench::AppState;
use autosar_config_core::arxml::{is_project_manifest_file_name, resolve_project_manifest_path};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::State;
use tauri_plugin_opener::OpenerExt;

#[cfg(not(feature = "native-webdriver"))]
pub(crate) const EXTERNAL_OPEN_EVENT: &str = "autra://open-external";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum ExternalOpenKind {
    Project,
    Dbc,
    Arxml,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct ExternalOpenRequest {
    pub kind: ExternalOpenKind,
    pub paths: Vec<String>,
}

fn extension_is_ascii_ignore_case(path: &Path, expected: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(expected))
}

fn resolve_candidate_path(raw: &str, cwd: Option<&Path>) -> PathBuf {
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        candidate
    } else if let Some(base) = cwd {
        base.join(candidate)
    } else {
        candidate
    }
}

/// Parses OS launch / second-instance CLI arguments into a structured open request.
///
/// Priority order: project manifest (`.autra`, `workbench-project.json`, or project directory)
/// > `.dbc` files > `.arxml` files. Flags starting with `-` are ignored.
pub(crate) fn parse_launch_request(
    argv: &[String],
    cwd: Option<&Path>,
) -> Option<ExternalOpenRequest> {
    let mut dbc_paths = Vec::new();
    let mut arxml_paths = Vec::new();
    for arg in argv.iter().skip(1) {
        let trimmed = arg.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let resolved = resolve_candidate_path(trimmed, cwd);
        if resolved
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(is_project_manifest_file_name)
        {
            return Some(ExternalOpenRequest {
                kind: ExternalOpenKind::Project,
                paths: vec![resolved.to_string_lossy().into_owned()],
            });
        }
        if resolved.is_dir()
            && let Ok(manifest) = resolve_project_manifest_path(&resolved)
        {
            return Some(ExternalOpenRequest {
                kind: ExternalOpenKind::Project,
                paths: vec![manifest.to_string_lossy().into_owned()],
            });
        }
        if extension_is_ascii_ignore_case(&resolved, "dbc") {
            dbc_paths.push(resolved.to_string_lossy().into_owned());
        } else if extension_is_ascii_ignore_case(&resolved, "arxml") {
            arxml_paths.push(resolved.to_string_lossy().into_owned());
        }
    }
    if !dbc_paths.is_empty() {
        return Some(ExternalOpenRequest {
            kind: ExternalOpenKind::Dbc,
            paths: dbc_paths,
        });
    }
    if !arxml_paths.is_empty() {
        return Some(ExternalOpenRequest {
            kind: ExternalOpenKind::Arxml,
            paths: arxml_paths,
        });
    }
    None
}

#[derive(Debug, PartialEq, Eq)]
enum FileManagerAction {
    OpenDirectory(PathBuf),
    RevealFile(PathBuf),
}

fn looks_like_url(value: &str) -> bool {
    if value.contains("://") {
        return true;
    }
    if let Some((scheme, _)) = value.split_once(':') {
        // Allow single-letter Windows drive prefixes (`C:\...`, `D:/...`), reject URL schemes.
        if scheme.len() >= 2
            && scheme
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
        {
            return true;
        }
    }
    false
}

fn open_file_manager_failed(
    path: impl std::fmt::Display,
    error: impl std::fmt::Display,
) -> autosar_config_core::LocalizedText {
    autosar_config_core::product_message!(
        "backend.desktop.open_file_manager_failed",
        "path" => path,
        "error" => error
    )
}

fn resolve_file_manager_target(
    raw_path: &str,
) -> Result<FileManagerAction, autosar_config_core::LocalizedText> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.path_required"
        ));
    }
    if looks_like_url(trimmed) {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    let path = Path::new(trimmed);
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(autosar_config_core::product_message!(
                "backend.desktop.path_not_found",
                "path" => trimmed
            ));
        }
        Err(error) => {
            return Err(open_file_manager_failed(trimmed, error));
        }
    };
    if meta.file_type().is_symlink() {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    if meta.is_dir() {
        Ok(FileManagerAction::OpenDirectory(path.to_path_buf()))
    } else if meta.is_file() {
        Ok(FileManagerAction::RevealFile(path.to_path_buf()))
    } else {
        Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ))
    }
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
mod portal_dir {
    use futures_lite::StreamExt;
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::fmt::Write as _;
    use std::future::Future;
    use std::io::{self, Read as _};
    use std::os::fd::{AsFd, AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Component, Path};
    use std::time::{Duration, Instant};

    pub(super) const OPEN_URI_PORTAL_SERVICE: &str = "org.freedesktop.portal.Desktop";
    pub(super) const OPEN_URI_PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
    pub(super) const OPEN_URI_PORTAL_INTERFACE: &str = "org.freedesktop.portal.OpenURI";
    pub(super) const OPEN_URI_OPEN_DIRECTORY_METHOD: &str = "OpenDirectory";
    pub(super) const PORTAL_REQUEST_INTERFACE: &str = "org.freedesktop.portal.Request";
    pub(super) const PORTAL_REQUEST_RESPONSE_SIGNAL: &str = "Response";
    pub(super) const PORTAL_REQUEST_PATH_PREFIX: &str = "/org/freedesktop/portal/desktop/request";
    pub(super) const PORTAL_REQUEST_CANCELLED_MESSAGE: &str =
        "portal OpenDirectory request cancelled by user (response=1)";

    pub(super) const PORTAL_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
    pub(super) const PORTAL_METHOD_TIMEOUT: Duration = Duration::from_secs(5);
    pub(super) const PORTAL_RESPONSE_TIMEOUT: Duration = Duration::from_secs(15);
    pub(super) const PORTAL_CLOSE_TIMEOUT: Duration = Duration::from_secs(1);
    pub(super) const PORTAL_SIGNAL_QUEUE_CAPACITY: usize = 64;

    /// Raw pre-subscribed `org.freedesktop.portal.Request.Response` envelope.
    /// Body decoding is deferred until BOTH `sender` and `path` match the authenticated
    /// `OpenDirectory` method reply `(reply.sender, reply.request_path)`.
    #[derive(Debug)]
    pub(super) struct RawPortalSignal<P> {
        pub sender: Option<String>,
        pub path: Option<String>,
        pub payload: P,
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(super) struct OpenDirectoryReply {
        pub sender: String,
        pub request_path: String,
    }

    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum PortalRequestOutcome {
        Success,
        Cancelled,
        Failed(String),
    }

    /// Generates an unpredictable 128-bit CSPRNG `handle_token` compliant with the XDG Desktop
    /// Portal Request specification (`[A-Za-z0-9_]+`).
    pub(super) fn next_portal_handle_token() -> Result<String, String> {
        let mut bytes = [0u8; 16];
        let mut urandom = std::fs::File::open("/dev/urandom")
            .map_err(|err| format!("failed to open /dev/urandom for portal handle_token: {err}"))?;
        urandom.read_exact(&mut bytes).map_err(|err| {
            format!("failed to read OS CSPRNG entropy for portal handle_token: {err}")
        })?;
        let mut token = String::with_capacity("autra_open_dir_".len() + bytes.len() * 2);
        token.push_str("autra_open_dir_");
        for byte in bytes {
            let _ = write!(&mut token, "{byte:02x}");
        }
        Ok(token)
    }

    /// Computes the XDG Desktop Portal predicted Request object path:
    /// `/org/freedesktop/portal/desktop/request/<sender_without_colon_dots_as_underscores>/<token>`.
    pub(super) fn expected_portal_request_path(
        unique_name: &str,
        handle_token: &str,
    ) -> Result<String, String> {
        let sender = unique_name.strip_prefix(':').unwrap_or(unique_name).trim();
        if sender.is_empty() {
            return Err("D-Bus connection has empty unique name".to_owned());
        }
        if handle_token.is_empty()
            || !handle_token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err(format!("invalid portal handle_token: {handle_token:?}"));
        }
        let sanitized_sender = sender.replace('.', "_");
        Ok(format!(
            "{PORTAL_REQUEST_PATH_PREFIX}/{sanitized_sender}/{handle_token}"
        ))
    }

    /// Walks `dir` component by component from `/` with `O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC`,
    /// rejecting any symlink ancestor or non-directory replacement and returning a kernel-pinned
    /// directory descriptor that cannot be redirected by subsequent path swaps.
    pub(super) fn open_directory_fd_nofollow(dir: &Path) -> io::Result<OwnedFd> {
        if !dir.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "directory path must be absolute",
            ));
        }

        // SAFETY: `c"/"` is a valid NUL-terminated static path string and `libc::open` returns
        // either a fresh file descriptor or -1 on error.
        let root_raw = unsafe {
            libc::open(
                c"/".as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        if root_raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `root_raw` is a newly opened owned file descriptor (>= 0).
        let mut current = unsafe { OwnedFd::from_raw_fd(root_raw) };

        for component in dir.components() {
            match component {
                Component::RootDir | Component::CurDir => continue,
                Component::ParentDir | Component::Prefix(_) => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "unsafe directory path component",
                    ));
                }
                Component::Normal(segment) => {
                    let c_segment = CString::new(segment.as_bytes()).map_err(|_| {
                        io::Error::new(io::ErrorKind::InvalidInput, "interior NUL in path")
                    })?;
                    // SAFETY: `current` is an open directory fd and `c_segment` is NUL-terminated.
                    let next_raw = unsafe {
                        libc::openat(
                            current.as_raw_fd(),
                            c_segment.as_ptr(),
                            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                        )
                    };
                    if next_raw < 0 {
                        return Err(io::Error::last_os_error());
                    }
                    // SAFETY: `next_raw` is a newly opened owned file descriptor (>= 0).
                    current = unsafe { OwnedFd::from_raw_fd(next_raw) };
                }
            }
        }

        Ok(current)
    }

    /// Pins the parent directory component-by-component with `O_DIRECTORY | O_NOFOLLOW` and
    /// then opens the target leaf inside that pinned directory via
    /// `openat(parent_fd, leaf, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)` followed by
    /// `fstat` verifying `S_ISREG`.
    ///
    /// Per XDG OpenURI v3 (`org.freedesktop.portal.OpenURI.OpenDirectory`), the portal expects
    /// an fd for the **target file itself** so it opens its containing directory and highlights
    /// the file (passing the parent directory fd instead opens the grandparent directory).
    /// `O_NONBLOCK` guarantees opening a swapped FIFO cannot block before `fstat` rejects it.
    pub(super) fn open_regular_file_fd_nofollow(file: &Path) -> io::Result<OwnedFd> {
        if !file.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "target file path must be absolute",
            ));
        }
        let parent = file
            .parent()
            .filter(|candidate| !candidate.as_os_str().is_empty())
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "target file has no parent directory",
                )
            })?;
        let file_name = file.file_name().ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidInput, "target path has no file name")
        })?;
        let c_file_name = CString::new(file_name.as_bytes()).map_err(|_| {
            io::Error::new(io::ErrorKind::InvalidInput, "interior NUL in file name")
        })?;

        let parent_fd = open_directory_fd_nofollow(parent)?;

        // SAFETY: `parent_fd` is a valid pinned directory fd and `c_file_name` is NUL-terminated.
        // `O_NONBLOCK` avoids hanging if an attacker replaced the leaf with a FIFO.
        let file_raw = unsafe {
            libc::openat(
                parent_fd.as_raw_fd(),
                c_file_name.as_ptr(),
                libc::O_RDONLY | libc::O_NONBLOCK | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if file_raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `file_raw` is a newly opened owned file descriptor (>= 0).
        let file_fd = unsafe { OwnedFd::from_raw_fd(file_raw) };

        let mut stat_buf: libc::stat = unsafe { std::mem::zeroed() };
        // SAFETY: `file_fd` is a valid open fd and `stat_buf` is valid writable memory.
        if unsafe { libc::fstat(file_fd.as_raw_fd(), &mut stat_buf) } < 0 {
            return Err(io::Error::last_os_error());
        }
        if (stat_buf.st_mode & libc::S_IFMT) != libc::S_IFREG {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "target path is not a regular file",
            ));
        }

        Ok(file_fd)
    }

    /// Runs `fut` under a truly cancellable deadline backed by `async_io::Timer`.
    /// When `deadline` expires, `futures_lite::future::or` immediately drops `fut`, cancelling
    /// any in-flight D-Bus socket connect/auth handshake or signal wait and releasing owned FDs.
    pub(super) async fn with_cancellable_deadline<T, F>(
        deadline: Instant,
        timeout_message: impl FnOnce() -> String,
        fut: F,
    ) -> Result<T, String>
    where
        F: Future<Output = Result<T, String>>,
    {
        if Instant::now() >= deadline {
            return Err(timeout_message());
        }
        futures_lite::future::or(fut, async move {
            async_io::Timer::at(deadline).await;
            Err(timeout_message())
        })
        .await
    }

    #[derive(Clone, Copy, Debug)]
    pub(super) struct PortalTimeouts {
        pub connect: Duration,
        pub method: Duration,
        pub response: Duration,
    }

    impl PortalTimeouts {
        pub(super) const DEFAULT: Self = Self {
            connect: PORTAL_CONNECT_TIMEOUT,
            method: PORTAL_METHOD_TIMEOUT,
            response: PORTAL_RESPONSE_TIMEOUT,
        };

        pub(super) fn total_budget(self) -> Duration {
            self.connect + self.method + self.response
        }
    }

    /// Abstract async portal session transport used by both live `zbus::Connection` and
    /// deterministic unit tests (verifying connect cancellation, zero late `OpenDirectory`,
    /// `(sender, path)` signal authentication before decoding, fast-response races, and cleanup).
    pub(super) trait AsyncPortalSession {
        type FdHandle;
        type Payload;
        type Stream: futures_lite::Stream<Item = Result<RawPortalSignal<Self::Payload>, String>>
            + Unpin;

        fn unique_name(&self) -> Result<String, String>;

        fn subscribe_request_responses(
            &self,
            expected_path: &str,
        ) -> impl Future<Output = Result<Self::Stream, String>>;

        fn call_open_directory(
            &self,
            handle_token: &str,
            fd_handle: Self::FdHandle,
        ) -> impl Future<Output = Result<OpenDirectoryReply, String>>;

        fn decode_response_code(payload: Self::Payload) -> Result<u32, String>;

        fn close(self) -> impl Future<Output = ()>;
    }

    /// Executes the full XDG Desktop Portal `OpenURI.OpenDirectory` + `Request.Response` session
    /// under cancellable deadlines sharing `timeouts.total_budget()`:
    ///
    /// 1. Connect/auth runs under `min(now + connect, session_deadline)`. If it times out, the
    ///    connect future AND `fd_handle` are dropped immediately and `call_open_directory` is
    ///    NEVER called even if the bus later wakes up.
    /// 2. Pre-subscribes to `org.freedesktop.portal.Request.Response` BEFORE calling `OpenDirectory`.
    /// 3. Calls `OpenDirectory` transferring `fd_handle` (dropped immediately once the call settles)
    ///    and captures BOTH the authenticated unique `reply.sender` and `reply.request_path`.
    /// 4. Filters pre-buffered and live raw signals strictly on `(sender, path)` BEFORE decoding
    ///    payloads — foreign senders and corrupted payloads on other paths are ignored without
    ///    terminating the stream.
    /// 5. Always closes the established session on every exit path (success, cancel, fail, timeout).
    pub(super) async fn run_async_portal_session<S, Connect, ConnectFut>(
        fd_handle: S::FdHandle,
        handle_token: &str,
        timeouts: PortalTimeouts,
        connect: Connect,
    ) -> Result<PortalRequestOutcome, String>
    where
        S: AsyncPortalSession,
        Connect: FnOnce() -> ConnectFut,
        ConnectFut: Future<Output = Result<S, String>>,
    {
        let session_deadline = Instant::now() + timeouts.total_budget();
        let connect_deadline = session_deadline.min(Instant::now() + timeouts.connect);

        let session = with_cancellable_deadline(
            connect_deadline,
            || {
                format!(
                    "timed out after {}ms connecting to D-Bus session for {OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD}",
                    timeouts.connect.as_millis()
                )
            },
            connect(),
        )
        .await?;

        let result = async {
            let unique_name = session.unique_name()?;
            let expected_path = expected_portal_request_path(&unique_name, handle_token)?;

            let sub_deadline = session_deadline.min(Instant::now() + timeouts.method);
            let mut signal_stream = with_cancellable_deadline(
                sub_deadline,
                || {
                    format!(
                        "timed out subscribing to {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL}"
                    )
                },
                session.subscribe_request_responses(&expected_path),
            )
            .await?;

            let call_deadline = session_deadline.min(Instant::now() + timeouts.method);
            let reply = with_cancellable_deadline(
                call_deadline,
                || {
                    format!(
                        "timed out after {}ms invoking {OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD}",
                        timeouts.method.as_millis()
                    )
                },
                session.call_open_directory(handle_token, fd_handle),
            )
            .await?;

            if reply.sender.trim().is_empty() {
                return Err(format!(
                    "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} reply missing unique D-Bus sender"
                ));
            }

            let response_deadline = session_deadline.min(Instant::now() + timeouts.response);
            let outcome = loop {
                if Instant::now() >= response_deadline {
                    break PortalRequestOutcome::Failed(format!(
                        "timed out after {}ms waiting for {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} on {}",
                        timeouts.response.as_millis(),
                        reply.request_path
                    ));
                }

                let next_step = with_cancellable_deadline(
                    response_deadline,
                    || {
                        format!(
                            "timed out after {}ms waiting for {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} on {}",
                            timeouts.response.as_millis(),
                            reply.request_path
                        )
                    },
                    async { Ok(signal_stream.next().await) },
                )
                .await;

                match next_step {
                    Err(timeout_err) => break PortalRequestOutcome::Failed(timeout_err),
                    Ok(None) => {
                        break PortalRequestOutcome::Failed(format!(
                            "D-Bus session disconnected before {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} arrived"
                        ));
                    }
                    Ok(Some(Err(stream_err))) => {
                        break PortalRequestOutcome::Failed(format!(
                            "D-Bus signal stream error while awaiting {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL}: {stream_err}"
                        ));
                    }
                    Ok(Some(Ok(raw_signal))) => {
                        // Authenticate BOTH unique sender and object path strictly BEFORE decoding.
                        // Foreign senders and malformed payloads on other paths are ignored safely.
                        let sender_matches = raw_signal.sender.as_deref() == Some(reply.sender.as_str());
                        let path_matches =
                            raw_signal.path.as_deref() == Some(reply.request_path.as_str());
                        if !sender_matches || !path_matches {
                            continue;
                        }
                        match S::decode_response_code(raw_signal.payload) {
                            Ok(0) => break PortalRequestOutcome::Success,
                            Ok(1) => break PortalRequestOutcome::Cancelled,
                            Ok(2) => {
                                break PortalRequestOutcome::Failed(format!(
                                    "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} failed (portal response=2)"
                                ));
                            }
                            Ok(other) => {
                                break PortalRequestOutcome::Failed(format!(
                                    "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} returned unexpected portal response={other}"
                                ));
                            }
                            Err(decode_err) => {
                                break PortalRequestOutcome::Failed(format!(
                                    "failed to decode authenticated portal Response payload: {decode_err}"
                                ));
                            }
                        }
                    }
                }
            };

            drop(signal_stream);
            Ok(outcome)
        }
        .await;

        let _ = with_cancellable_deadline(
            Instant::now() + PORTAL_CLOSE_TIMEOUT,
            || "timed out closing D-Bus session".to_owned(),
            async move {
                session.close().await;
                Ok(())
            },
        )
        .await;

        result
    }

    struct ZbusPortalSession {
        connection: zbus::Connection,
    }

    struct ZbusRawSignalStream {
        inner: zbus::MessageStream,
    }

    impl futures_lite::Stream for ZbusRawSignalStream {
        type Item = Result<RawPortalSignal<zbus::Message>, String>;

        fn poll_next(
            mut self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Self::Item>> {
            match std::pin::Pin::new(&mut self.inner).poll_next(cx) {
                std::task::Poll::Pending => std::task::Poll::Pending,
                std::task::Poll::Ready(None) => std::task::Poll::Ready(None),
                std::task::Poll::Ready(Some(Err(err))) => {
                    std::task::Poll::Ready(Some(Err(err.to_string())))
                }
                std::task::Poll::Ready(Some(Ok(msg))) => {
                    let header = msg.header();
                    let sender = header.sender().map(|s| s.to_string());
                    let path = header.path().map(|p| p.to_string());
                    std::task::Poll::Ready(Some(Ok(RawPortalSignal {
                        sender,
                        path,
                        payload: msg,
                    })))
                }
            }
        }
    }

    impl AsyncPortalSession for ZbusPortalSession {
        type FdHandle = OwnedFd;
        type Payload = zbus::Message;
        type Stream = ZbusRawSignalStream;

        fn unique_name(&self) -> Result<String, String> {
            self.connection
                .unique_name()
                .ok_or_else(|| "D-Bus session connection missing unique name".to_owned())
                .map(|name| name.to_string())
        }

        async fn subscribe_request_responses(
            &self,
            _expected_path: &str,
        ) -> Result<Self::Stream, String> {
            // Restrict daemon routing to signals owned by `org.freedesktop.portal.Desktop` on
            // `org.freedesktop.portal.Request.Response`, buffering raw messages (without decoding
            // bodies) before calling `OpenDirectory` so fast responses and legacy request paths
            // are captured without races, while the receive loop enforces exact `(unique_sender, path)`
            // matching prior to body decoding.
            let rule = zbus::MatchRule::builder()
                .msg_type(zbus::message::Type::Signal)
                .sender(OPEN_URI_PORTAL_SERVICE)
                .map_err(|err| format!("invalid portal sender match rule: {err}"))?
                .interface(PORTAL_REQUEST_INTERFACE)
                .map_err(|err| format!("invalid portal Request interface match rule: {err}"))?
                .member(PORTAL_REQUEST_RESPONSE_SIGNAL)
                .map_err(|err| format!("invalid portal Response member match rule: {err}"))?
                .build();
            let stream = zbus::MessageStream::for_match_rule(
                rule,
                &self.connection,
                Some(PORTAL_SIGNAL_QUEUE_CAPACITY),
            )
            .await
            .map_err(|err| {
                format!(
                    "failed to subscribe to {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL}: {err}"
                )
            })?;
            Ok(ZbusRawSignalStream { inner: stream })
        }

        async fn call_open_directory(
            &self,
            handle_token: &str,
            file_fd: OwnedFd,
        ) -> Result<OpenDirectoryReply, String> {
            let mut options: HashMap<&str, zbus::zvariant::Value<'_>> = HashMap::new();
            options.insert("handle_token", zbus::zvariant::Value::from(handle_token));
            let reply = self
                .connection
                .call_method(
                    Some(OPEN_URI_PORTAL_SERVICE),
                    OPEN_URI_PORTAL_PATH,
                    Some(OPEN_URI_PORTAL_INTERFACE),
                    OPEN_URI_OPEN_DIRECTORY_METHOD,
                    &("", zbus::zvariant::Fd::from(file_fd.as_fd()), options),
                )
                .await
                .map_err(|err| {
                    format!(
                        "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} ({OPEN_URI_PORTAL_SERVICE} {OPEN_URI_PORTAL_PATH}) failed: {err}"
                    )
                })?;
            let sender = reply
                .header()
                .sender()
                .ok_or_else(|| {
                    format!(
                        "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} reply missing unique D-Bus sender"
                    )
                })?
                .to_string();
            let actual_handle: zbus::zvariant::OwnedObjectPath =
                reply.body().deserialize().map_err(|err| {
                    format!(
                        "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} returned invalid request handle: {err}"
                    )
                })?;
            // Drop `file_fd` immediately after the method reply arrives so the target file FD
            // is never held open while waiting on user interaction in a portal dialog.
            drop(file_fd);
            Ok(OpenDirectoryReply {
                sender,
                request_path: actual_handle.to_string(),
            })
        }

        fn decode_response_code(payload: Self::Payload) -> Result<u32, String> {
            let (response_code, _results): (u32, HashMap<String, zbus::zvariant::OwnedValue>) =
                payload
                    .body()
                    .deserialize()
                    .map_err(|err| err.to_string())?;
            Ok(response_code)
        }

        async fn close(self) {
            let _ = self.connection.close().await;
        }
    }

    /// Invokes `org.freedesktop.portal.OpenURI.OpenDirectory` asynchronously with a pinned
    /// **regular file fd**, CSPRNG `handle_token`, `(reply_sender, actual_path)` signal binding,
    /// and a truly cancellable async deadline covering connect/auth + subscribe + call + response.
    pub(super) async fn open_file_location_via_portal_fd(
        file_fd: OwnedFd,
    ) -> Result<PortalRequestOutcome, String> {
        let handle_token = next_portal_handle_token()?;
        let timeouts = PortalTimeouts::DEFAULT;
        run_async_portal_session(file_fd, &handle_token, timeouts, move || async move {
            let connection = zbus::connection::Builder::session()
                .map_err(|err| format!("D-Bus session address resolution failed: {err}"))?
                .method_timeout(timeouts.method)
                .build()
                .await
                .map_err(|err| format!("D-Bus session connection failed: {err}"))?;
            Ok(ZbusPortalSession { connection })
        })
        .await
    }

    #[cfg(test)]
    pub(super) async fn open_file_location_via_portal_fd_at_address(
        file_fd: OwnedFd,
        address: &str,
        timeouts: PortalTimeouts,
    ) -> Result<PortalRequestOutcome, String> {
        let handle_token = next_portal_handle_token()?;
        let address = address.to_owned();
        run_async_portal_session(file_fd, &handle_token, timeouts, move || async move {
            let connection = zbus::connection::Builder::address(address.as_str())
                .map_err(|err| format!("D-Bus test address parse failed: {err}"))?
                .method_timeout(timeouts.method)
                .build()
                .await
                .map_err(|err| format!("D-Bus session connection failed: {err}"))?;
            Ok(ZbusPortalSession { connection })
        })
        .await
    }

    #[cfg(test)]
    pub(super) fn open_file_location_via_portal_with<F, E>(
        file: &Path,
        mut send_file_fd: F,
    ) -> Result<PortalRequestOutcome, String>
    where
        F: FnMut(OwnedFd) -> Result<PortalRequestOutcome, E>,
        E: std::fmt::Display,
    {
        let file_fd = open_regular_file_fd_nofollow(file)
            .map_err(|err| format!("pinned regular file open failed: {err}"))?;
        send_file_fd(file_fd).map_err(|err| err.to_string())
    }
}

/// Dispatches direct file-manager actions while preserving the security invariant that files
/// are never executed directly.
fn execute_direct_file_manager_action<E, OpenDir, RevealFile>(
    action: FileManagerAction,
    mut open_dir: OpenDir,
    mut reveal_file: RevealFile,
) -> Result<(), autosar_config_core::LocalizedText>
where
    E: std::fmt::Display,
    OpenDir: FnMut(&Path) -> Result<(), E>,
    RevealFile: FnMut(&Path) -> Result<(), E>,
{
    match action {
        FileManagerAction::OpenDirectory(dir) => {
            open_dir(&dir).map_err(|error| open_file_manager_failed(dir.display(), error))
        }
        FileManagerAction::RevealFile(file) => {
            // Reveal the file inside its parent folder; never execute the file directly.
            reveal_file(&file).map_err(|error| open_file_manager_failed(file.display(), error))
        }
    }
}

/// Linux/BSD file-manager action dispatcher with XDG Desktop Portal `OpenURI.OpenDirectory`
/// fallback when `tauri-plugin-opener` 2.7.3's `reveal_item_in_dir` fails (due to its swapped
/// D-Bus service/interface names and invalid string-URI signature whenever `FileManager1` is absent).
/// Never falls back to generic `open_path`.
#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
async fn execute_file_manager_action_with_portal_fallback<
    E,
    F,
    OpenDir,
    RevealFile,
    PortalRevealFile,
    PortalFut,
>(
    action: FileManagerAction,
    mut open_dir: OpenDir,
    mut reveal_file: RevealFile,
    mut portal_reveal_file: PortalRevealFile,
) -> Result<(), autosar_config_core::LocalizedText>
where
    E: std::fmt::Display,
    F: std::fmt::Display,
    OpenDir: FnMut(&Path) -> Result<(), E>,
    RevealFile: FnMut(&Path) -> Result<(), E>,
    PortalRevealFile: FnMut(&Path) -> PortalFut,
    PortalFut: std::future::Future<Output = Result<portal_dir::PortalRequestOutcome, F>>,
{
    match action {
        FileManagerAction::OpenDirectory(dir) => {
            open_dir(&dir).map_err(|error| open_file_manager_failed(dir.display(), error))
        }
        FileManagerAction::RevealFile(file) => match reveal_file(&file) {
            Ok(()) => Ok(()),
            Err(reveal_error) => match portal_reveal_file(&file).await {
                Ok(portal_dir::PortalRequestOutcome::Success) => Ok(()),
                Ok(portal_dir::PortalRequestOutcome::Cancelled) => Err(open_file_manager_failed(
                    file.display(),
                    portal_dir::PORTAL_REQUEST_CANCELLED_MESSAGE,
                )),
                Ok(portal_dir::PortalRequestOutcome::Failed(portal_error)) => {
                    Err(open_file_manager_failed(
                        file.display(),
                        format!(
                            "{reveal_error}; portal OpenDirectory fallback failed: {portal_error}"
                        ),
                    ))
                }
                Err(portal_error) => Err(open_file_manager_failed(
                    file.display(),
                    format!("{reveal_error}; portal OpenDirectory fallback failed: {portal_error}"),
                )),
            },
        },
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_in_file_manager(
    app: tauri::AppHandle,
    path: String,
) -> Result<(), autosar_config_core::LocalizedText> {
    let action = resolve_file_manager_target(&path)?;
    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    {
        match action {
            FileManagerAction::OpenDirectory(dir) => {
                tauri::async_runtime::spawn_blocking(move || {
                    execute_direct_file_manager_action(
                        FileManagerAction::OpenDirectory(dir),
                        |d| app.opener().open_path(d.to_string_lossy(), None::<&str>),
                        |file| app.opener().reveal_item_in_dir(file),
                    )
                })
                .await
                .map_err(|err| {
                    open_file_manager_failed(path, format!("background opener task failed: {err}"))
                })?
            }
            FileManagerAction::RevealFile(file) => {
                let reveal_file = file.clone();
                let reveal_result = tauri::async_runtime::spawn_blocking(move || {
                    app.opener()
                        .reveal_item_in_dir(&reveal_file)
                        .map_err(|err| err.to_string())
                })
                .await
                .map_err(|err| {
                    open_file_manager_failed(
                        path.clone(),
                        format!("background opener task failed: {err}"),
                    )
                })?;

                execute_file_manager_action_with_portal_fallback(
                    FileManagerAction::RevealFile(file),
                    |_| -> Result<(), String> { Ok(()) },
                    |_| reveal_result.clone(),
                    |target: &Path| {
                        let target_path = target.to_path_buf();
                        async move {
                            let file_fd = tauri::async_runtime::spawn_blocking(move || {
                                portal_dir::open_regular_file_fd_nofollow(&target_path).map_err(
                                    |err| format!("pinned regular file open failed: {err}"),
                                )
                            })
                            .await
                            .map_err(|err| {
                                format!("pinned regular file open task failed: {err}")
                            })??;
                            portal_dir::open_file_location_via_portal_fd(file_fd).await
                        }
                    },
                )
                .await
            }
        }
    }
    #[cfg(not(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    )))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            execute_direct_file_manager_action(
                action,
                |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
                |file| app.opener().reveal_item_in_dir(file),
            )
        })
        .await
        .map_err(|err| {
            open_file_manager_failed(path, format!("background opener task failed: {err}"))
        })?
    }
}

pub(crate) const CUSTOM_TEST_DOCS_URL: &str = "https://github.com/g1331/autra/blob/master/docs/development/testing/native.md#custom-app-tests";

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_custom_test_docs(
    app: tauri::AppHandle,
) -> Result<(), autosar_config_core::LocalizedText> {
    app.opener()
        .open_url(CUSTOM_TEST_DOCS_URL, None::<&str>)
        .map_err(|error| error.to_string().into())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) fn take_pending_external_open(
    state: State<'_, Arc<AppState>>,
) -> Option<ExternalOpenRequest> {
    state.take_pending_external_open()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let dir = std::env::temp_dir().join(format!(
                "autra-desktop-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            let dir = PathBuf::from(crate::workbench::display_path_string(
                &fs::canonicalize(&dir).unwrap(),
            ));
            Self(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn key_of(error: &autosar_config_core::LocalizedText) -> String {
        serde_json::to_value(error).unwrap()["key"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }

    #[test]
    fn parse_launch_request_classifies_autra_legacy_dir_dbc_and_arxml() {
        let temp = TempDir::new();
        let autra_file = temp.0.join("Chassis.autra");
        fs::write(&autra_file, "{}").unwrap();

        let from_file = parse_launch_request(
            &["autra".into(), "--verbose".into(), "Chassis.autra".into()],
            Some(&temp.0),
        )
        .unwrap();
        assert_eq!(from_file.kind, ExternalOpenKind::Project);
        assert_eq!(
            from_file.paths,
            vec![autra_file.to_string_lossy().into_owned()]
        );

        let from_dir = parse_launch_request(
            &["autra".into(), temp.0.to_string_lossy().into_owned()],
            None,
        )
        .unwrap();
        assert_eq!(from_dir.kind, ExternalOpenKind::Project);
        assert_eq!(
            from_dir.paths,
            vec![autra_file.to_string_lossy().into_owned()]
        );

        let dbc = parse_launch_request(
            &["autra".into(), "bus1.dbc".into(), "bus2.DBC".into()],
            Some(&temp.0),
        )
        .unwrap();
        assert_eq!(dbc.kind, ExternalOpenKind::Dbc);
        assert_eq!(dbc.paths.len(), 2);

        let arxml =
            parse_launch_request(&["autra".into(), "ecuc.arxml".into()], Some(&temp.0)).unwrap();
        assert_eq!(arxml.kind, ExternalOpenKind::Arxml);
        assert_eq!(arxml.paths.len(), 1);

        assert!(parse_launch_request(&["autra".into(), "--flag".into()], Some(&temp.0)).is_none());
    }

    #[test]
    fn custom_test_docs_url_points_to_existing_native_doc_anchor() {
        assert!(
            CUSTOM_TEST_DOCS_URL.ends_with("docs/development/testing/native.md#custom-app-tests")
        );
        let doc = include_str!("../../docs/development/testing/native.md");
        assert!(doc.contains("<a id=\"custom-app-tests\"></a>"));
        assert!(doc.contains("app/tests/*.c"));
        assert!(doc.contains("Mock_Rte"));
        assert!(doc.contains("ctest --test-dir build -R '^app_'"));
    }

    #[test]
    fn resolve_file_manager_target_allows_dirs_and_reveals_files_but_rejects_unsafe_inputs() {
        let temp = TempDir::new();
        let file = temp.0.join("ecu_host.exe");
        fs::write(&file, b"binary").unwrap();

        assert_eq!(
            resolve_file_manager_target(&temp.0.to_string_lossy()).unwrap(),
            FileManagerAction::OpenDirectory(temp.0.clone())
        );
        // Executable files are NEVER opened directly; they are only revealed in their folder.
        assert_eq!(
            resolve_file_manager_target(&file.to_string_lossy()).unwrap(),
            FileManagerAction::RevealFile(file.clone())
        );

        assert_eq!(
            key_of(&resolve_file_manager_target("   ").unwrap_err()),
            "backend.desktop.path_required"
        );
        for unsafe_input in [
            "https://example.com",
            "file:///etc/passwd",
            "mailto:dev@example.com",
            "relative/path",
            &format!("{}/../escape", temp.0.display()),
        ] {
            assert_eq!(
                key_of(&resolve_file_manager_target(unsafe_input).unwrap_err()),
                "backend.desktop.unsafe_path",
                "expected unsafe rejection for {unsafe_input}"
            );
        }
        assert_eq!(
            key_of(
                &resolve_file_manager_target(&temp.0.join("missing").to_string_lossy())
                    .unwrap_err()
            ),
            "backend.desktop.path_not_found"
        );

        #[cfg(unix)]
        {
            let link = temp.0.join("link-to-file");
            std::os::unix::fs::symlink(&file, &link).unwrap();
            assert_eq!(
                key_of(&resolve_file_manager_target(&link.to_string_lossy()).unwrap_err()),
                "backend.desktop.unsafe_path"
            );
        }
    }

    fn render_catalog_template(
        locale: &str,
        key: &str,
        params: &serde_json::Map<String, serde_json::Value>,
    ) -> String {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../core/src/messages.json"))
                .expect("valid messages.json");
        let template = catalog[locale][key]
            .as_str()
            .unwrap_or_else(|| panic!("missing template {locale}:{key}"));
        let mut rendered = String::new();
        let mut remaining = template;
        while let Some(start) = remaining.find("{{") {
            rendered.push_str(&remaining[..start]);
            let rest = &remaining[start + 2..];
            let end = rest.find("}}").expect("closed placeholder");
            let name = &rest[..end];
            let value = params
                .get(name)
                .and_then(serde_json::Value::as_str)
                .unwrap_or_else(|| panic!("missing parameter {name:?} for {locale}:{key}"));
            rendered.push_str(value);
            remaining = &rest[end + 2..];
        }
        rendered.push_str(remaining);
        rendered
    }

    #[test]
    fn open_file_manager_failed_renders_path_in_both_locales() {
        let sample_path = "/workspace/Chassis/ECU.autra";
        let sample_error = "permission denied";
        let message = open_file_manager_failed(sample_path, sample_error);
        let wire = serde_json::to_value(&message).unwrap();
        assert_eq!(wire["key"], "backend.desktop.open_file_manager_failed");
        let params = wire["params"].as_object().unwrap();
        assert_eq!(
            params.get("path").and_then(|v| v.as_str()),
            Some(sample_path)
        );
        assert_eq!(
            params.get("error").and_then(|v| v.as_str()),
            Some(sample_error)
        );

        let rendered_en = message.to_string();
        assert_eq!(
            rendered_en,
            format!("Could not open {sample_path} in the file manager: {sample_error}")
        );
        assert!(rendered_en.contains(sample_path));
        assert!(!rendered_en.contains("{path}"));
        assert!(!rendered_en.contains("{error}"));

        let rendered_zh =
            render_catalog_template("zh-CN", "backend.desktop.open_file_manager_failed", params);
        assert_eq!(
            rendered_zh,
            format!("无法在文件管理器中打开 {sample_path}：{sample_error}")
        );
        assert!(rendered_zh.contains(sample_path));
        assert!(!rendered_zh.contains("{path}"));
        assert!(!rendered_zh.contains("{error}"));

        #[cfg(unix)]
        {
            let temp = TempDir::new();
            let file = temp.0.join("ecu_host.exe");
            fs::write(&file, b"binary").unwrap();
            let invalid_child = file.join("child").to_string_lossy().into_owned();
            let err = resolve_file_manager_target(&invalid_child).unwrap_err();
            let err_wire = serde_json::to_value(&err).unwrap();
            assert_eq!(err_wire["key"], "backend.desktop.open_file_manager_failed");
            let err_params = err_wire["params"].as_object().unwrap();
            assert_eq!(
                err_params.get("path").and_then(|v| v.as_str()),
                Some(invalid_child.as_str())
            );
            let err_en = err.to_string();
            assert!(err_en.contains(&invalid_child));
            assert!(!err_en.contains("{path}"));
            let err_zh = render_catalog_template(
                "zh-CN",
                "backend.desktop.open_file_manager_failed",
                err_params,
            );
            assert!(err_zh.contains(&invalid_child));
            assert!(!err_zh.contains("{path}"));
        }
    }

    #[test]
    fn execute_direct_file_manager_action_opens_dirs_and_reveals_files_without_executing() {
        let temp = TempDir::new();
        let file = temp.0.join("EchoApplication.c");
        fs::write(&file, b"int main(void) { return 0; }\n").unwrap();

        let mut opened_dirs: Vec<PathBuf> = Vec::new();
        let mut revealed_files: Vec<PathBuf> = Vec::new();

        execute_direct_file_manager_action(
            FileManagerAction::OpenDirectory(temp.0.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |target| -> Result<(), &'static str> {
                revealed_files.push(target.to_path_buf());
                Ok(())
            },
        )
        .expect("opening directory should succeed");
        assert_eq!(opened_dirs, vec![temp.0.clone()]);
        assert!(revealed_files.is_empty());

        opened_dirs.clear();
        execute_direct_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |target| -> Result<(), &'static str> {
                revealed_files.push(target.to_path_buf());
                Ok(())
            },
        )
        .expect("revealing file should succeed without opening directory directly");
        assert!(opened_dirs.is_empty());
        assert_eq!(revealed_files, vec![file.clone()]);

        let err = execute_direct_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |_| -> Result<(), &'static str> { Ok(()) },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
        )
        .expect_err("failed direct reveal must return structured localized error");
        assert_eq!(key_of(&err), "backend.desktop.open_file_manager_failed");
        assert!(err.to_string().contains("reveal failed"));
    }

    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    #[test]
    fn linux_execute_file_manager_action_with_portal_fallback_never_calls_generic_open_path() {
        let temp = TempDir::new();
        let file = temp.0.join("EchoApplication.c");
        fs::write(&file, b"int main(void) { return 0; }\n").unwrap();

        futures_lite::future::block_on(async {
            // 1. Direct reveal succeeds -> neither generic open_dir nor portal fallback is invoked.
            let mut opened_dirs: Vec<PathBuf> = Vec::new();
            let mut revealed_files: Vec<PathBuf> = Vec::new();
            let mut portal_calls: Vec<PathBuf> = Vec::new();
            execute_file_manager_action_with_portal_fallback(
                FileManagerAction::RevealFile(file.clone()),
                |dir| -> Result<(), &'static str> {
                    opened_dirs.push(dir.to_path_buf());
                    Ok(())
                },
                |target| -> Result<(), &'static str> {
                    revealed_files.push(target.to_path_buf());
                    Ok(())
                },
                |target: &Path| {
                    portal_calls.push(target.to_path_buf());
                    async { Ok::<_, &'static str>(portal_dir::PortalRequestOutcome::Success) }
                },
            )
            .await
            .expect("direct reveal should succeed");
            assert_eq!(revealed_files, vec![file.clone()]);
            assert!(opened_dirs.is_empty());
            assert!(portal_calls.is_empty());

            // 2. Reveal fails with OpenURI error -> invokes portal OpenDirectory fallback and NEVER generic open_dir.
            opened_dirs.clear();
            portal_calls.clear();
            execute_file_manager_action_with_portal_fallback(
                FileManagerAction::RevealFile(file.clone()),
                |dir| -> Result<(), &'static str> {
                    opened_dirs.push(dir.to_path_buf());
                    Ok(())
                },
                |_| -> Result<(), &'static str> {
                    Err("org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files")
                },
                |target: &Path| {
                    portal_calls.push(target.to_path_buf());
                    async { Ok::<_, &'static str>(portal_dir::PortalRequestOutcome::Success) }
                },
            )
            .await
            .expect("portal OpenDirectory fallback should recover from broken upstream reveal");
            assert!(
                opened_dirs.is_empty(),
                "must never fall back to generic open_path"
            );
            assert_eq!(portal_calls, vec![file.clone()]);

            // 3. User cancels portal request (Response=1) -> distinct cancellation error, never Ok(()), never generic open_dir.
            opened_dirs.clear();
            let cancelled_err = execute_file_manager_action_with_portal_fallback(
                FileManagerAction::RevealFile(file.clone()),
                |dir| -> Result<(), &'static str> {
                    opened_dirs.push(dir.to_path_buf());
                    Ok(())
                },
                |_| -> Result<(), &'static str> { Err("org.freedesktop.portal.OpenURI failed") },
                |_: &Path| async {
                    Ok::<_, &'static str>(portal_dir::PortalRequestOutcome::Cancelled)
                },
            )
            .await
            .expect_err("cancelled portal request must not pretend Ok(())");
            assert!(opened_dirs.is_empty());
            let cancelled_rendered = cancelled_err.to_string();
            assert!(
                cancelled_rendered.contains(portal_dir::PORTAL_REQUEST_CANCELLED_MESSAGE),
                "{cancelled_rendered}"
            );
            assert!(
                !cancelled_rendered.contains("portal OpenDirectory fallback failed"),
                "cancellation must stay distinguishable from portal launch failures: {cancelled_rendered}"
            );

            // 4. Double failure (reveal + portal OpenDirectory failure/timeout) -> preserves both errors and target file path; still NEVER calls generic open_dir.
            opened_dirs.clear();
            let both_err = execute_file_manager_action_with_portal_fallback(
                FileManagerAction::RevealFile(file.clone()),
                |dir| -> Result<(), &'static str> {
                    opened_dirs.push(dir.to_path_buf());
                    Ok(())
                },
                |_| -> Result<(), &'static str> {
                    Err("org.freedesktop.portal.OpenURI service unknown")
                },
                |_: &Path| async {
                    Ok::<_, &'static str>(portal_dir::PortalRequestOutcome::Failed(
                        "org.freedesktop.portal.OpenURI.OpenDirectory denied by desktop portal"
                            .to_owned(),
                    ))
                },
            )
            .await
            .expect_err("double failure must return structured localized error");
            assert!(
                opened_dirs.is_empty(),
                "must never fall back to generic open_path on portal failure"
            );
            assert_eq!(
                key_of(&both_err),
                "backend.desktop.open_file_manager_failed"
            );
            let rendered = both_err.to_string();
            assert!(rendered.contains(&file.display().to_string()), "{rendered}");
            assert!(
                rendered.contains("org.freedesktop.portal.OpenURI service unknown"),
                "{rendered}"
            );
            assert!(
                rendered.contains("OpenDirectory denied by desktop portal"),
                "{rendered}"
            );
        });
    }

    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    #[test]
    fn linux_portal_regular_file_fd_pins_target_file_and_rejects_toctou_symlinks_dirs_and_fifos() {
        use std::ffi::CString;
        use std::os::fd::AsRawFd;
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::MetadataExt;

        // Single-source-of-truth D-Bus constants match XDG Desktop Portal OpenURI & Request spec.
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_SERVICE,
            "org.freedesktop.portal.Desktop"
        );
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_PATH,
            "/org/freedesktop/portal/desktop"
        );
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_INTERFACE,
            "org.freedesktop.portal.OpenURI"
        );
        assert_eq!(portal_dir::OPEN_URI_OPEN_DIRECTORY_METHOD, "OpenDirectory");
        assert_eq!(
            portal_dir::PORTAL_REQUEST_INTERFACE,
            "org.freedesktop.portal.Request"
        );
        assert_eq!(portal_dir::PORTAL_REQUEST_RESPONSE_SIGNAL, "Response");

        let temp = TempDir::new();
        let project_dir = temp.0.join("project");
        let src_dir = project_dir.join("src");
        fs::create_dir_all(&src_dir).unwrap();
        let target_file = src_dir.join("EchoApplication.c");
        fs::write(&target_file, b"int main(void) { return 0; }\n").unwrap();
        let src_dir_meta = fs::metadata(&src_dir).unwrap();
        let target_file_meta = fs::metadata(&target_file).unwrap();

        // 1. Nested `/project/src/EchoApplication.c`: fd passed to OpenDirectory MUST be the
        //    target regular file itself (S_ISREG, exact st_dev/st_ino of EchoApplication.c —
        //    NOT parent dir `/project/src`), AND stays pinned even if `src` is renamed afterwards!
        let moved_aside = project_dir.join("src-moved-aside");
        let mut generic_open_calls = 0usize;
        let mut observed_regular_file_fd = false;
        futures_lite::future::block_on(execute_file_manager_action_with_portal_fallback(
            FileManagerAction::RevealFile(target_file.clone()),
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
            |file: &Path| {
                let res = portal_dir::open_file_location_via_portal_with(
                    file,
                    |fd| -> Result<_, String> {
                        // Rename parent directory and plant a decoy executable right before portal IPC!
                        fs::rename(&src_dir, &moved_aside).map_err(|e| e.to_string())?;
                        fs::write(&src_dir, b"#!/bin/sh\necho swapped\n")
                            .map_err(|e| e.to_string())?;

                        let mut stat_buf: libc::stat = unsafe { std::mem::zeroed() };
                        let rc = unsafe { libc::fstat(fd.as_raw_fd(), &mut stat_buf) };
                        assert_eq!(rc, 0, "fstat on pinned file fd must succeed");
                        assert_eq!(
                            stat_buf.st_mode & libc::S_IFMT,
                            libc::S_IFREG,
                            "OpenDirectory fd must refer to the target regular file, not a directory"
                        );
                        assert_eq!(stat_buf.st_dev as u64, target_file_meta.dev());
                        assert_eq!(stat_buf.st_ino as u64, target_file_meta.ino());
                        assert_ne!(
                            stat_buf.st_ino as u64,
                            src_dir_meta.ino(),
                            "OpenDirectory fd must NOT be the parent directory inode"
                        );
                        observed_regular_file_fd = true;
                        Ok(portal_dir::PortalRequestOutcome::Success)
                    },
                );
                async move { res }
            },
        ))
        .expect(
            "pinned target regular file fd must succeed even when parent is renamed afterwards",
        );
        assert!(observed_regular_file_fd);
        assert_eq!(generic_open_calls, 0);

        // Restore `/project/src` for subsequent negative counterexamples.
        fs::remove_file(&src_dir).unwrap();
        fs::rename(&moved_aside, &src_dir).unwrap();

        // 2. Counterexample: Target replaced with a symlink after resolve_file_manager_target -> rejected (O_NOFOLLOW).
        let decoy_target = project_dir.join("decoy.txt");
        fs::write(&decoy_target, b"decoy").unwrap();
        fs::remove_file(&target_file).unwrap();
        std::os::unix::fs::symlink(&decoy_target, &target_file).unwrap();
        let symlink_err = portal_dir::open_regular_file_fd_nofollow(&target_file)
            .expect_err("leaf symlink must be rejected by O_NOFOLLOW");
        assert_eq!(symlink_err.raw_os_error(), Some(libc::ELOOP));

        // 3. Counterexample: Target replaced with a directory -> rejected by fstat S_ISREG.
        fs::remove_file(&target_file).unwrap();
        fs::create_dir(&target_file).unwrap();
        let dir_err = portal_dir::open_regular_file_fd_nofollow(&target_file)
            .expect_err("directory leaf must be rejected by S_ISREG");
        assert_eq!(dir_err.kind(), std::io::ErrorKind::InvalidInput);

        // 4. Counterexample: Target replaced with a FIFO (named pipe) -> rejected immediately
        //    WITHOUT blocking (O_NONBLOCK + fstat S_ISREG), and generic open_path is NEVER called.
        fs::remove_dir(&target_file).unwrap();
        let c_fifo = CString::new(target_file.as_os_str().as_bytes()).unwrap();
        let mkfifo_rc = unsafe { libc::mkfifo(c_fifo.as_ptr(), 0o600) };
        assert_eq!(mkfifo_rc, 0, "mkfifo should create named pipe for test");
        let mut portal_fd_calls = 0usize;
        let fifo_err =
            futures_lite::future::block_on(execute_file_manager_action_with_portal_fallback(
                FileManagerAction::RevealFile(target_file.clone()),
                |_| -> Result<(), &'static str> {
                    generic_open_calls += 1;
                    Ok(())
                },
                |_| -> Result<(), &'static str> { Err("OpenURI ServiceUnknown") },
                |file: &Path| {
                    let res = portal_dir::open_file_location_via_portal_with(
                        file,
                        |_fd| -> Result<_, String> {
                            portal_fd_calls += 1;
                            Ok(portal_dir::PortalRequestOutcome::Success)
                        },
                    );
                    async move { res }
                },
            ))
            .expect_err("FIFO leaf must be rejected without blocking");
        assert_eq!(portal_fd_calls, 0);
        assert_eq!(generic_open_calls, 0);
        assert!(fifo_err.to_string().contains("OpenURI ServiceUnknown"));
        assert!(fifo_err.to_string().contains("not a regular file"));

        // 5. Counterexample: Parent directory replaced with executable file before fallback opens it -> rejected (ENOTDIR).
        fs::remove_file(&target_file).unwrap();
        fs::remove_dir_all(&src_dir).unwrap();
        fs::write(&src_dir, b"#!/bin/sh\necho pwned\n").unwrap();
        let toctou_err = portal_dir::open_regular_file_fd_nofollow(&target_file)
            .expect_err("non-directory parent must be rejected by O_DIRECTORY");
        assert_eq!(toctou_err.raw_os_error(), Some(libc::ENOTDIR));

        // 6. Counterexample: Symlink in an ANCESTOR path component -> rejected by component-wise O_NOFOLLOW.
        let real_root = temp.0.join("real-root");
        let real_nested = real_root.join("nested");
        fs::create_dir_all(&real_nested).unwrap();
        let real_file = real_nested.join("app.c");
        fs::write(&real_file, b"").unwrap();
        let symlink_ancestor = temp.0.join("linked-root");
        std::os::unix::fs::symlink(&real_root, &symlink_ancestor).unwrap();
        let via_symlink_ancestor = symlink_ancestor.join("nested").join("app.c");
        let ancestor_err = portal_dir::open_regular_file_fd_nofollow(&via_symlink_ancestor)
            .expect_err(
                "symlinked ancestor directory must be rejected by component-wise O_NOFOLLOW",
            );
        assert!(
            matches!(
                ancestor_err.raw_os_error(),
                Some(libc::ELOOP) | Some(libc::ENOTDIR)
            ),
            "expected ELOOP or ENOTDIR for symlink ancestor, got {ancestor_err:?}"
        );
    }

    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    #[test]
    fn linux_portal_authenticates_sender_and_path_before_decode_and_cancels_stalled_connect() {
        use std::collections::VecDeque;
        use std::pin::Pin;
        use std::sync::atomic::{AtomicBool, AtomicUsize};
        use std::sync::{Arc, Mutex};
        use std::task::{Context, Poll, Waker};
        use std::time::Duration;

        // 0. CSPRNG `handle_token` produces unpredictable 128-bit hex tokens valid for XDG Request paths.
        let tok_a = portal_dir::next_portal_handle_token().unwrap();
        let tok_b = portal_dir::next_portal_handle_token().unwrap();
        assert_ne!(tok_a, tok_b, "CSPRNG handle tokens must be unique");
        assert!(tok_a.starts_with("autra_open_dir_"), "{tok_a}");
        assert_eq!(tok_a.len(), "autra_open_dir_".len() + 32, "{tok_a}");
        assert!(
            tok_a["autra_open_dir_".len()..]
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')),
            "token entropy suffix must be lowercase hex: {tok_a}"
        );
        assert_eq!(
            portal_dir::expected_portal_request_path(":1.42", &tok_a).unwrap(),
            format!("/org/freedesktop/portal/desktop/request/1_42/{tok_a}")
        );
        assert!(portal_dir::expected_portal_request_path(":1.42", "bad-token!").is_err());

        #[derive(Debug, Clone, Copy)]
        enum MockPayload {
            Valid(u32),
            Malformed,
        }

        struct MockStreamState {
            queue: VecDeque<Result<portal_dir::RawPortalSignal<MockPayload>, String>>,
            closed: bool,
            waker: Option<Waker>,
        }

        struct MockStream {
            state: Arc<Mutex<MockStreamState>>,
        }

        impl MockStream {
            fn push(&self, item: Result<portal_dir::RawPortalSignal<MockPayload>, String>) {
                let mut guard = self.state.lock().unwrap();
                guard.queue.push_back(item);
                if let Some(waker) = guard.waker.take() {
                    waker.wake();
                }
            }
        }

        impl Clone for MockStream {
            fn clone(&self) -> Self {
                Self {
                    state: Arc::clone(&self.state),
                }
            }
        }

        impl futures_lite::Stream for MockStream {
            type Item = Result<portal_dir::RawPortalSignal<MockPayload>, String>;

            fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
                let mut guard = self.state.lock().unwrap();
                if let Some(item) = guard.queue.pop_front() {
                    return Poll::Ready(Some(item));
                }
                if guard.closed {
                    return Poll::Ready(None);
                }
                guard.waker = Some(cx.waker().clone());
                Poll::Pending
            }
        }

        struct MockSession {
            unique_name: String,
            stream: MockStream,
            reply_sender: String,
            reply_path: String,
            subscribed: Arc<AtomicBool>,
            open_dir_calls: Arc<AtomicUsize>,
            closed: Arc<AtomicBool>,
            on_call_signals: Vec<portal_dir::RawPortalSignal<MockPayload>>,
        }

        impl MockSession {
            fn new(
                reply_sender: &str,
                reply_path: &str,
                open_dir_calls: Arc<AtomicUsize>,
                on_call_signals: Vec<portal_dir::RawPortalSignal<MockPayload>>,
            ) -> (Self, MockStream, Arc<AtomicBool>, Arc<AtomicBool>) {
                let stream = MockStream {
                    state: Arc::new(Mutex::new(MockStreamState {
                        queue: VecDeque::new(),
                        closed: false,
                        waker: None,
                    })),
                };
                let subscribed = Arc::new(AtomicBool::new(false));
                let closed = Arc::new(AtomicBool::new(false));
                let session = Self {
                    unique_name: ":1.88".to_owned(),
                    stream: stream.clone(),
                    reply_sender: reply_sender.to_owned(),
                    reply_path: reply_path.to_owned(),
                    subscribed: Arc::clone(&subscribed),
                    open_dir_calls,
                    closed: Arc::clone(&closed),
                    on_call_signals,
                };
                (session, stream, subscribed, closed)
            }
        }

        impl portal_dir::AsyncPortalSession for MockSession {
            type FdHandle = Arc<()>;
            type Payload = (Arc<AtomicUsize>, MockPayload);
            type Stream = MappedMockStream;

            fn unique_name(&self) -> Result<String, String> {
                Ok(self.unique_name.clone())
            }

            async fn subscribe_request_responses(
                &self,
                _expected_path: &str,
            ) -> Result<Self::Stream, String> {
                self.subscribed.store(true, Ordering::SeqCst);
                Ok(MappedMockStream {
                    inner: self.stream.clone(),
                    decode_counter: Arc::new(AtomicUsize::new(0)),
                })
            }

            async fn call_open_directory(
                &self,
                _handle_token: &str,
                fd_handle: Arc<()>,
            ) -> Result<portal_dir::OpenDirectoryReply, String> {
                assert!(
                    self.subscribed.load(Ordering::SeqCst),
                    "subscription MUST occur before OpenDirectory"
                );
                self.open_dir_calls.fetch_add(1, Ordering::SeqCst);
                // Emit any pre-reply signals BEFORE returning to exercise fast-response races.
                for sig in &self.on_call_signals {
                    self.stream.push(Ok(portal_dir::RawPortalSignal {
                        sender: sig.sender.clone(),
                        path: sig.path.clone(),
                        payload: sig.payload,
                    }));
                }
                drop(fd_handle);
                Ok(portal_dir::OpenDirectoryReply {
                    sender: self.reply_sender.clone(),
                    request_path: self.reply_path.clone(),
                })
            }

            fn decode_response_code(payload: Self::Payload) -> Result<u32, String> {
                let (counter, inner) = payload;
                counter.fetch_add(1, Ordering::SeqCst);
                match inner {
                    MockPayload::Valid(code) => Ok(code),
                    MockPayload::Malformed => Err(
                        "corrupted D-Bus Response body must never be decoded for ignored messages"
                            .to_owned(),
                    ),
                }
            }

            async fn close(self) {
                self.closed.store(true, Ordering::SeqCst);
                let mut guard = self.stream.state.lock().unwrap();
                guard.closed = true;
                if let Some(waker) = guard.waker.take() {
                    waker.wake();
                }
            }
        }

        struct MappedMockStream {
            inner: MockStream,
            decode_counter: Arc<AtomicUsize>,
        }

        impl futures_lite::Stream for MappedMockStream {
            type Item =
                Result<portal_dir::RawPortalSignal<(Arc<AtomicUsize>, MockPayload)>, String>;

            fn poll_next(
                mut self: Pin<&mut Self>,
                cx: &mut Context<'_>,
            ) -> Poll<Option<Self::Item>> {
                match Pin::new(&mut self.inner).poll_next(cx) {
                    Poll::Pending => Poll::Pending,
                    Poll::Ready(None) => Poll::Ready(None),
                    Poll::Ready(Some(Err(err))) => Poll::Ready(Some(Err(err))),
                    Poll::Ready(Some(Ok(sig))) => {
                        Poll::Ready(Some(Ok(portal_dir::RawPortalSignal {
                            sender: sig.sender,
                            path: sig.path,
                            payload: (Arc::clone(&self.decode_counter), sig.payload),
                        })))
                    }
                }
            }
        }

        let fast_timeouts = portal_dir::PortalTimeouts {
            connect: Duration::from_secs(2),
            method: Duration::from_secs(2),
            response: Duration::from_secs(2),
        };

        futures_lite::future::block_on(async {
            // P1-1 Counterexample ①: Forged `Response(0)` from foreign sender `:1.999` on the
            // EXACT same request path arrives first, followed by real portal `:1.42` failure `Response(2)`.
            // Must NEVER falsely succeed!
            let path_1 = format!("/org/freedesktop/portal/desktop/request/1_88/{tok_a}");
            let calls_1 = Arc::new(AtomicUsize::new(0));
            let (sess_1, _stream_1, _, closed_1) = MockSession::new(
                ":1.42",
                &path_1,
                Arc::clone(&calls_1),
                vec![
                    portal_dir::RawPortalSignal {
                        sender: Some(":1.999".to_owned()),
                        path: Some(path_1.clone()),
                        payload: MockPayload::Valid(0),
                    },
                    portal_dir::RawPortalSignal {
                        sender: Some(":1.42".to_owned()),
                        path: Some(path_1.clone()),
                        payload: MockPayload::Valid(2),
                    },
                ],
            );
            let outcome_1 = portal_dir::run_async_portal_session(
                Arc::new(()),
                &tok_a,
                fast_timeouts,
                || async move { Ok(sess_1) },
            )
            .await
            .unwrap();
            assert!(closed_1.load(Ordering::SeqCst));
            match outcome_1 {
                portal_dir::PortalRequestOutcome::Failed(msg) => {
                    assert!(msg.contains("response=2"), "{msg}");
                }
                other => panic!("forged sender Response(0) must be ignored, got {other:?}"),
            }

            // P1-1 Counterexample ②: Malformed payload on ANOTHER path (even from real sender `:1.42`)
            // arrives first -> must NOT be decoded or abort listening; real Response(0) succeeds!
            let path_2 = format!("/org/freedesktop/portal/desktop/request/1_88/{tok_b}");
            let calls_2 = Arc::new(AtomicUsize::new(0));
            let (sess_2, _stream_2, _, closed_2) = MockSession::new(
                ":1.42",
                &path_2,
                Arc::clone(&calls_2),
                vec![
                    portal_dir::RawPortalSignal {
                        sender: Some(":1.42".to_owned()),
                        path: Some(
                            "/org/freedesktop/portal/desktop/request/1_88/unrelated_request"
                                .to_owned(),
                        ),
                        payload: MockPayload::Malformed,
                    },
                    portal_dir::RawPortalSignal {
                        sender: Some(":1.999".to_owned()),
                        path: Some(path_2.clone()),
                        payload: MockPayload::Malformed,
                    },
                    portal_dir::RawPortalSignal {
                        sender: Some(":1.42".to_owned()),
                        path: Some(path_2.clone()),
                        payload: MockPayload::Valid(0),
                    },
                ],
            );
            let outcome_2 = portal_dir::run_async_portal_session(
                Arc::new(()),
                &tok_b,
                fast_timeouts,
                || async move { Ok(sess_2) },
            )
            .await
            .unwrap();
            assert_eq!(outcome_2, portal_dir::PortalRequestOutcome::Success);
            assert!(closed_2.load(Ordering::SeqCst));

            // P1-1 Counterexample ③: Fast-response race — real sender `:1.42` emits Response(0)
            // BEFORE `OpenDirectory` method reply returns -> pre-subscription buffers it cleanly!
            let calls_3 = Arc::new(AtomicUsize::new(0));
            let (sess_3, _, _, closed_3) = MockSession::new(
                ":1.42",
                &path_1,
                Arc::clone(&calls_3),
                vec![portal_dir::RawPortalSignal {
                    sender: Some(":1.42".to_owned()),
                    path: Some(path_1.clone()),
                    payload: MockPayload::Valid(0),
                }],
            );
            let outcome_3 = portal_dir::run_async_portal_session(
                Arc::new(()),
                &tok_a,
                fast_timeouts,
                || async move { Ok(sess_3) },
            )
            .await
            .unwrap();
            assert_eq!(outcome_3, portal_dir::PortalRequestOutcome::Success);
            assert!(closed_3.load(Ordering::SeqCst));

            // P1-1 Counterexample ④: Legacy portal returns a DIFFERENT request path than predicted
            // -> still matched accurately by `(reply.sender, reply.request_path)`!
            let legacy_path = "/org/freedesktop/portal/desktop/request/1_88/legacy_override_path";
            let calls_4 = Arc::new(AtomicUsize::new(0));
            let (sess_4, stream_4, _, closed_4) =
                MockSession::new(":1.55", legacy_path, Arc::clone(&calls_4), vec![]);
            // Emit Response(1) asynchronously after OpenDirectory returns to also verify Cancelled.
            let stream_4_bg = stream_4.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(10));
                stream_4_bg.push(Ok(portal_dir::RawPortalSignal {
                    sender: Some(":1.55".to_owned()),
                    path: Some(legacy_path.to_owned()),
                    payload: MockPayload::Valid(1),
                }));
            });
            let outcome_4 = portal_dir::run_async_portal_session(
                Arc::new(()),
                &tok_a,
                fast_timeouts,
                || async move { Ok(sess_4) },
            )
            .await
            .unwrap();
            assert_eq!(outcome_4, portal_dir::PortalRequestOutcome::Cancelled);
            assert!(closed_4.load(Ordering::SeqCst));

            // P1-2 Counterexample ⑤: Stalled D-Bus connect/auth handshake hits cancellable deadline:
            //   - connect future is immediately dropped (`active_connects == 0`)
            //   - target file FD sentinel is immediately dropped (`strong_count == 1`)
            //   - releasing the stalled connect gate later yields strictly 0 late `OpenDirectory` calls
            //   - subsequent healthy retry invokes `OpenDirectory` strictly 1 time
            //   - repeating stalled connect timeouts 5x accumulates 0 lingering futures or FDs!
            struct GateState {
                released: bool,
                wakers: Vec<Waker>,
            }
            struct StalledConnectFuture {
                gate: Arc<Mutex<GateState>>,
                active_connects: Arc<AtomicUsize>,
                open_dir_calls: Arc<AtomicUsize>,
            }
            impl Drop for StalledConnectFuture {
                fn drop(&mut self) {
                    self.active_connects.fetch_sub(1, Ordering::SeqCst);
                }
            }
            impl std::future::Future for StalledConnectFuture {
                type Output = Result<MockSession, String>;
                fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
                    let mut guard = self.gate.lock().unwrap();
                    if guard.released {
                        let (sess, _, _, _) = MockSession::new(
                            ":1.42",
                            "/org/freedesktop/portal/desktop/request/1_88/late",
                            Arc::clone(&self.open_dir_calls),
                            vec![],
                        );
                        Poll::Ready(Ok(sess))
                    } else {
                        guard.wakers.push(cx.waker().clone());
                        Poll::Pending
                    }
                }
            }

            let active_connects = Arc::new(AtomicUsize::new(0));
            let open_dir_calls = Arc::new(AtomicUsize::new(0));
            let fd_sentinel = Arc::new(());
            let tight_timeouts = portal_dir::PortalTimeouts {
                connect: Duration::from_millis(35),
                method: Duration::from_millis(50),
                response: Duration::from_millis(50),
            };

            let gates: Vec<Arc<Mutex<GateState>>> = (0..5)
                .map(|_| {
                    Arc::new(Mutex::new(GateState {
                        released: false,
                        wakers: Vec::new(),
                    }))
                })
                .collect();

            for gate in &gates {
                let err = portal_dir::run_async_portal_session(
                    Arc::clone(&fd_sentinel),
                    &tok_a,
                    tight_timeouts,
                    || {
                        active_connects.fetch_add(1, Ordering::SeqCst);
                        StalledConnectFuture {
                            gate: Arc::clone(gate),
                            active_connects: Arc::clone(&active_connects),
                            open_dir_calls: Arc::clone(&open_dir_calls),
                        }
                    },
                )
                .await
                .expect_err("stalled connect handshake must time out under cancellable deadline");
                assert!(err.contains("timed out"), "{err}");
                assert_eq!(
                    active_connects.load(Ordering::SeqCst),
                    0,
                    "timed-out connect future must be dropped immediately"
                );
                assert_eq!(
                    Arc::strong_count(&fd_sentinel),
                    1,
                    "target file FD must be released immediately on connect timeout"
                );
                assert_eq!(open_dir_calls.load(Ordering::SeqCst), 0);
            }

            // Release ALL stalled gates after timeout -> still strictly 0 late `OpenDirectory` calls!
            for gate in &gates {
                let mut guard = gate.lock().unwrap();
                guard.released = true;
                for waker in guard.wakers.drain(..) {
                    waker.wake();
                }
            }
            async_io::Timer::after(Duration::from_millis(30)).await;
            assert_eq!(
                open_dir_calls.load(Ordering::SeqCst),
                0,
                "releasing stalled handshakes after timeout must produce ZERO late OpenDirectory calls"
            );
            assert_eq!(active_connects.load(Ordering::SeqCst), 0);
            assert_eq!(Arc::strong_count(&fd_sentinel), 1);

            // P1-2 Counterexample ⑥: Missing Response signal times out cleanly within
            // `timeouts.response` and closes the established session without hanging.
            let timeout_calls = Arc::new(AtomicUsize::new(0));
            let (timeout_sess, _timeout_stream, _, timeout_closed) =
                MockSession::new(":1.42", &path_1, Arc::clone(&timeout_calls), vec![]);
            let timeout_outcome = portal_dir::run_async_portal_session(
                Arc::clone(&fd_sentinel),
                &tok_a,
                tight_timeouts,
                || async move { Ok(timeout_sess) },
            )
            .await
            .unwrap();
            assert_eq!(timeout_calls.load(Ordering::SeqCst), 1);
            assert!(timeout_closed.load(Ordering::SeqCst));
            assert_eq!(Arc::strong_count(&fd_sentinel), 1);
            match timeout_outcome {
                portal_dir::PortalRequestOutcome::Failed(msg) => {
                    assert!(msg.contains("timed out"), "{msg}");
                }
                other => panic!("missing Response must time out as Failed, got {other:?}"),
            }

            // Subsequent user retry succeeds and opens strictly ONCE.
            let (retry_sess, _, _, retry_closed) = MockSession::new(
                ":1.42",
                &path_1,
                Arc::clone(&open_dir_calls),
                vec![portal_dir::RawPortalSignal {
                    sender: Some(":1.42".to_owned()),
                    path: Some(path_1.clone()),
                    payload: MockPayload::Valid(0),
                }],
            );
            let retry_outcome = portal_dir::run_async_portal_session(
                Arc::clone(&fd_sentinel),
                &tok_a,
                fast_timeouts,
                || async move { Ok(retry_sess) },
            )
            .await
            .unwrap();
            assert_eq!(retry_outcome, portal_dir::PortalRequestOutcome::Success);
            assert_eq!(open_dir_calls.load(Ordering::SeqCst), 1);
            assert!(retry_closed.load(Ordering::SeqCst));
            assert_eq!(Arc::strong_count(&fd_sentinel), 1);

            // P1-2 Counterexample ⑦: Real `zbus::connection::Builder::address` against a stalled
            // Unix domain socket (accepts connection, never answers SASL auth) must cancel within
            // `connect` budget and drop the client socket immediately (peer observes EOF).
            use std::io::Read as _;
            use std::os::unix::net::UnixListener;
            let sock_temp = TempDir::new();
            let sock_path = sock_temp.0.join("stalled-dbus.sock");
            let dummy_file = sock_temp.0.join("target.c");
            fs::write(&dummy_file, b"int x;\n").unwrap();
            let listener = UnixListener::bind(&sock_path).unwrap();
            let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
            let peer_handle = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                // Hold the socket silent until after the client times out, then drain until EOF.
                let _ = done_rx.recv_timeout(Duration::from_secs(5));
                let mut buf = [0u8; 256];
                loop {
                    match stream.read(&mut buf) {
                        Ok(0) => return true,
                        Ok(_) => continue,
                        Err(err) if err.kind() == std::io::ErrorKind::ConnectionReset => {
                            return true;
                        }
                        Err(_) => return false,
                    }
                }
            });
            let real_fd = portal_dir::open_regular_file_fd_nofollow(&dummy_file).unwrap();
            let dummy_meta = fs::metadata(&dummy_file).unwrap();
            let raw_fd_num = std::os::fd::AsRawFd::as_raw_fd(&real_fd);
            let started = std::time::Instant::now();
            let zbus_err = portal_dir::open_file_location_via_portal_fd_at_address(
                real_fd,
                &format!("unix:path={}", sock_path.display()),
                portal_dir::PortalTimeouts {
                    connect: Duration::from_millis(80),
                    method: Duration::from_millis(80),
                    response: Duration::from_millis(80),
                },
            )
            .await
            .expect_err("real zbus connect against stalled socket must time out");
            assert!(
                started.elapsed() < Duration::from_secs(2),
                "real zbus connect timeout took too long: {:?}",
                started.elapsed()
            );
            assert!(zbus_err.contains("timed out"), "{zbus_err}");
            // Verify the target file fd was closed immediately upon connect timeout (tolerant of
            // concurrent test threads reusing the numeric fd slot for a different inode).
            let mut probe_stat: libc::stat = unsafe { std::mem::zeroed() };
            let still_same_file = unsafe { libc::fstat(raw_fd_num, &mut probe_stat) } == 0
                && probe_stat.st_dev as u64 == std::os::unix::fs::MetadataExt::dev(&dummy_meta)
                && probe_stat.st_ino as u64 == std::os::unix::fs::MetadataExt::ino(&dummy_meta);
            assert!(
                !still_same_file,
                "real target OwnedFd must be closed immediately on connect timeout"
            );
            let _ = done_tx.send(());
            assert!(
                peer_handle.join().unwrap(),
                "real zbus client socket must close cleanly on connect cancellation (peer sees EOF)"
            );
        });
    }
}
