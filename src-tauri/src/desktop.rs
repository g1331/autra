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
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::io;
    use std::os::fd::{AsFd, AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Component, Path};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc::{self, RecvTimeoutError};
    use std::time::{Duration, Instant};

    pub(super) const OPEN_URI_PORTAL_SERVICE: &str = "org.freedesktop.portal.Desktop";
    pub(super) const OPEN_URI_PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
    pub(super) const OPEN_URI_PORTAL_INTERFACE: &str = "org.freedesktop.portal.OpenURI";
    pub(super) const OPEN_URI_OPEN_DIRECTORY_METHOD: &str = "OpenDirectory";
    pub(super) const PORTAL_REQUEST_INTERFACE: &str = "org.freedesktop.portal.Request";
    pub(super) const PORTAL_REQUEST_RESPONSE_SIGNAL: &str = "Response";
    pub(super) const PORTAL_REQUEST_PATH_PREFIX: &str = "/org/freedesktop/portal/desktop/request";

    pub(super) const PORTAL_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
    pub(super) const PORTAL_METHOD_TIMEOUT: Duration = Duration::from_secs(5);
    pub(super) const PORTAL_RESPONSE_TIMEOUT: Duration = Duration::from_secs(15);

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(super) struct PortalResponseSignal {
        pub path: String,
        pub response_code: u32,
    }

    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum PortalRequestOutcome {
        Success,
        Cancelled,
        Failed(String),
    }

    pub(super) fn next_portal_handle_token() -> String {
        static NEXT_TOKEN: AtomicU64 = AtomicU64::new(0);
        format!(
            "autra_open_dir_{}_{}",
            std::process::id(),
            NEXT_TOKEN.fetch_add(1, Ordering::Relaxed)
        )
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

    /// Executes the XDG Desktop Portal `Request.Response` protocol:
    /// 1. Computes the predicted request path and subscribes to `org.freedesktop.portal.Request.Response`
    ///    **before** invoking `OpenDirectory` (preventing missed fast responses).
    /// 2. Calls `OpenDirectory` with `handle_token` in options and reads the actual Request path.
    /// 3. Waits up to `response_timeout` for the matching `Response(u, a{sv})` signal (tolerating
    ///    both predicted paths and legacy portals that return a different request path).
    /// 4. Closes the connection on completion or timeout so no background reader thread leaks.
    pub(super) fn run_portal_request_protocol<Subscribe, Call, Close>(
        unique_name: &str,
        handle_token: &str,
        response_timeout: Duration,
        subscribe_before_call: Subscribe,
        call_open_directory: Call,
        close_connection: Close,
    ) -> Result<PortalRequestOutcome, String>
    where
        Subscribe:
            FnOnce(&str) -> Result<mpsc::Receiver<Result<PortalResponseSignal, String>>, String>,
        Call: FnOnce(&str) -> Result<String, String>,
        Close: FnOnce(),
    {
        let expected_path = expected_portal_request_path(unique_name, handle_token)?;
        let rx = match subscribe_before_call(&expected_path) {
            Ok(rx) => rx,
            Err(err) => {
                close_connection();
                return Err(err);
            }
        };

        let actual_path = match call_open_directory(handle_token) {
            Ok(path) => path,
            Err(err) => {
                close_connection();
                return Err(err);
            }
        };

        let deadline = Instant::now() + response_timeout;
        let outcome = loop {
            let now = Instant::now();
            if now >= deadline {
                break PortalRequestOutcome::Failed(format!(
                    "timed out after {}ms waiting for {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} on {actual_path}",
                    response_timeout.as_millis()
                ));
            }
            let remaining = deadline.saturating_duration_since(now);
            match rx.recv_timeout(remaining) {
                Ok(Ok(signal)) => {
                    if signal.path != actual_path {
                        continue;
                    }
                    break match signal.response_code {
                        0 => PortalRequestOutcome::Success,
                        1 => PortalRequestOutcome::Cancelled,
                        2 => PortalRequestOutcome::Failed(format!(
                            "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} failed (portal response=2)"
                        )),
                        other => PortalRequestOutcome::Failed(format!(
                            "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} returned unexpected portal response={other}"
                        )),
                    };
                }
                Ok(Err(stream_err)) => {
                    break PortalRequestOutcome::Failed(format!(
                        "D-Bus signal stream error while awaiting {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL}: {stream_err}"
                    ));
                }
                Err(RecvTimeoutError::Timeout) => {
                    break PortalRequestOutcome::Failed(format!(
                        "timed out after {}ms waiting for {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} on {actual_path}",
                        response_timeout.as_millis()
                    ));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    break PortalRequestOutcome::Failed(format!(
                        "D-Bus session disconnected before {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL} arrived"
                    ));
                }
            }
        };

        close_connection();
        Ok(outcome)
    }

    fn execute_portal_open_directory_session(
        file_fd: OwnedFd,
        method_timeout: Duration,
        response_timeout: Duration,
    ) -> Result<PortalRequestOutcome, String> {
        let connection = zbus::blocking::connection::Builder::session()
            .map_err(|err| format!("D-Bus session address resolution failed: {err}"))?
            .method_timeout(method_timeout)
            .build()
            .map_err(|err| format!("D-Bus session connection failed: {err}"))?;

        let unique_name = connection
            .unique_name()
            .ok_or_else(|| "D-Bus session connection missing unique name".to_owned())?
            .to_string();
        let handle_token = next_portal_handle_token();

        let close_conn = connection.clone();
        run_portal_request_protocol(
            &unique_name,
            &handle_token,
            response_timeout,
            |_expected_path| {
                // Subscribe to all `org.freedesktop.portal.Request.Response` signals on our
                // unique connection BEFORE calling `OpenDirectory`. This eliminates the fast-response
                // race and also handles legacy portals that return a request path different from
                // the predicted `handle_token` path.
                let rule = zbus::MatchRule::builder()
                    .msg_type(zbus::message::Type::Signal)
                    .interface(PORTAL_REQUEST_INTERFACE)
                    .map_err(|err| format!("invalid portal Request interface match rule: {err}"))?
                    .member(PORTAL_REQUEST_RESPONSE_SIGNAL)
                    .map_err(|err| format!("invalid portal Response member match rule: {err}"))?
                    .build();
                let signal_iter =
                    zbus::blocking::MessageIterator::for_match_rule(rule, &connection, Some(32))
                        .map_err(|err| {
                            format!(
                                "failed to subscribe to {PORTAL_REQUEST_INTERFACE}.{PORTAL_REQUEST_RESPONSE_SIGNAL}: {err}"
                            )
                        })?;

                let (tx, rx) = mpsc::channel();
                std::thread::Builder::new()
                    .name("autra-portal-signal".to_owned())
                    .spawn(move || {
                        for next_msg in signal_iter {
                            match next_msg {
                                Ok(msg) => {
                                    let Some(path) = msg.header().path().map(|p| p.to_string())
                                    else {
                                        continue;
                                    };
                                    match msg.body().deserialize::<(
                                        u32,
                                        HashMap<String, zbus::zvariant::OwnedValue>,
                                    )>() {
                                        Ok((response_code, _results)) => {
                                            if tx
                                                .send(Ok(PortalResponseSignal {
                                                    path,
                                                    response_code,
                                                }))
                                                .is_err()
                                            {
                                                break;
                                            }
                                        }
                                        Err(err) => {
                                            let _ = tx.send(Err(format!(
                                                "failed to decode portal Response payload: {err}"
                                            )));
                                            break;
                                        }
                                    }
                                }
                                Err(err) => {
                                    let _ = tx.send(Err(err.to_string()));
                                    break;
                                }
                            }
                        }
                    })
                    .map_err(|err| format!("failed to spawn portal signal reader: {err}"))?;
                Ok(rx)
            },
            |token| {
                let mut options: HashMap<&str, zbus::zvariant::Value<'_>> = HashMap::new();
                options.insert("handle_token", zbus::zvariant::Value::from(token));
                let reply = connection
                    .call_method(
                        Some(OPEN_URI_PORTAL_SERVICE),
                        OPEN_URI_PORTAL_PATH,
                        Some(OPEN_URI_PORTAL_INTERFACE),
                        OPEN_URI_OPEN_DIRECTORY_METHOD,
                        &("", zbus::zvariant::Fd::from(file_fd.as_fd()), options),
                    )
                    .map_err(|err| {
                        format!(
                            "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} ({OPEN_URI_PORTAL_SERVICE} {OPEN_URI_PORTAL_PATH}) failed: {err}"
                        )
                    })?;
                let actual_handle: zbus::zvariant::OwnedObjectPath =
                    reply.body().deserialize().map_err(|err| {
                        format!(
                            "{OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} returned invalid request handle: {err}"
                        )
                    })?;
                Ok(actual_handle.to_string())
            },
            move || {
                let _ = close_conn.close();
            },
        )
    }

    /// Invokes `org.freedesktop.portal.OpenURI.OpenDirectory` with a pinned **regular file fd**
    /// (bypassing `tauri-plugin-opener` 2.7.3's swapped service/interface and string-URI bug),
    /// subscribes to `org.freedesktop.portal.Request.Response` before the call, and bounds every
    /// phase (connect, method call, and portal response wait) with explicit timeouts.
    pub(super) fn open_file_location_via_portal_fd(
        file_fd: OwnedFd,
    ) -> Result<PortalRequestOutcome, String> {
        let total_budget = PORTAL_CONNECT_TIMEOUT + PORTAL_METHOD_TIMEOUT + PORTAL_RESPONSE_TIMEOUT;
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("autra-portal-open-dir".to_owned())
            .spawn(move || {
                let result = execute_portal_open_directory_session(
                    file_fd,
                    PORTAL_METHOD_TIMEOUT,
                    PORTAL_RESPONSE_TIMEOUT,
                );
                let _ = tx.send(result);
            })
            .map_err(|err| format!("failed to spawn OpenURI portal helper: {err}"))?;

        match rx.recv_timeout(total_budget) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => Err(format!(
                "timed out after {}s waiting for {OPEN_URI_PORTAL_INTERFACE}.{OPEN_URI_OPEN_DIRECTORY_METHOD} session",
                total_budget.as_secs()
            )),
            Err(RecvTimeoutError::Disconnected) => {
                Err("OpenURI portal helper terminated unexpectedly".to_owned())
            }
        }
    }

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

const PORTAL_REQUEST_CANCELLED_MESSAGE: &str =
    "portal OpenDirectory request cancelled by user (response=1)";

#[derive(Debug, PartialEq, Eq)]
enum PortalRevealFallbackOutcome {
    Success,
    Cancelled,
    Failed(String),
}

/// Dispatches file-manager actions while preserving the security invariant that files are
/// never executed directly and mutable string paths are never passed to generic openers on
/// file-reveal fallback.
///
/// On Linux/BSD, `tauri-plugin-opener` 2.7.3's `reveal_item_in_dir` tries
/// `org.freedesktop.FileManager1` and then falls back to `org.freedesktop.portal.OpenURI`
/// with swapped D-Bus service/interface names and an invalid string-URI signature, which fails
/// whenever `FileManager1` is absent. When `portal_reveal_file` is provided, a failed reveal
/// pins the target regular file via component-wise `O_DIRECTORY | O_NOFOLLOW` + `openat(O_NONBLOCK | O_NOFOLLOW)` + `fstat(S_ISREG)`,
/// invokes XDG Desktop Portal `OpenURI.OpenDirectory` with that regular file FD, and awaits
/// `org.freedesktop.portal.Request.Response` — never falling back to generic `open_path`.
fn execute_file_manager_action<E, F, OpenDir, RevealFile, PortalRevealFile>(
    action: FileManagerAction,
    mut open_dir: OpenDir,
    mut reveal_file: RevealFile,
    mut portal_reveal_file: Option<PortalRevealFile>,
) -> Result<(), autosar_config_core::LocalizedText>
where
    E: std::fmt::Display,
    F: std::fmt::Display,
    OpenDir: FnMut(&Path) -> Result<(), E>,
    RevealFile: FnMut(&Path) -> Result<(), E>,
    PortalRevealFile: FnMut(&Path) -> Result<PortalRevealFallbackOutcome, F>,
{
    match action {
        FileManagerAction::OpenDirectory(dir) => {
            open_dir(&dir).map_err(|error| open_file_manager_failed(dir.display(), error))
        }
        FileManagerAction::RevealFile(file) => {
            // Reveal the file inside its parent folder; never execute the file directly.
            match reveal_file(&file) {
                Ok(()) => Ok(()),
                Err(reveal_error) => {
                    if let Some(ref mut reveal_via_portal) = portal_reveal_file {
                        match reveal_via_portal(&file) {
                            Ok(PortalRevealFallbackOutcome::Success) => return Ok(()),
                            Ok(PortalRevealFallbackOutcome::Cancelled) => {
                                return Err(open_file_manager_failed(
                                    file.display(),
                                    PORTAL_REQUEST_CANCELLED_MESSAGE,
                                ));
                            }
                            Ok(PortalRevealFallbackOutcome::Failed(portal_error)) => {
                                return Err(open_file_manager_failed(
                                    file.display(),
                                    format!(
                                        "{reveal_error}; portal OpenDirectory fallback failed: {portal_error}"
                                    ),
                                ));
                            }
                            Err(portal_error) => {
                                return Err(open_file_manager_failed(
                                    file.display(),
                                    format!(
                                        "{reveal_error}; portal OpenDirectory fallback failed: {portal_error}"
                                    ),
                                ));
                            }
                        }
                    }
                    Err(open_file_manager_failed(file.display(), reveal_error))
                }
            }
        }
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_in_file_manager(
    app: tauri::AppHandle,
    path: String,
) -> Result<(), autosar_config_core::LocalizedText> {
    let action = resolve_file_manager_target(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(any(
            target_os = "linux",
            target_os = "dragonfly",
            target_os = "freebsd",
            target_os = "netbsd",
            target_os = "openbsd"
        ))]
        {
            execute_file_manager_action(
                action,
                |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
                |file| app.opener().reveal_item_in_dir(file),
                Some(|file: &Path| {
                    portal_dir::open_file_location_via_portal_with(
                        file,
                        portal_dir::open_file_location_via_portal_fd,
                    )
                    .map(|outcome| match outcome {
                        portal_dir::PortalRequestOutcome::Success => {
                            PortalRevealFallbackOutcome::Success
                        }
                        portal_dir::PortalRequestOutcome::Cancelled => {
                            PortalRevealFallbackOutcome::Cancelled
                        }
                        portal_dir::PortalRequestOutcome::Failed(detail) => {
                            PortalRevealFallbackOutcome::Failed(detail)
                        }
                    })
                }),
            )
        }
        #[cfg(not(any(
            target_os = "linux",
            target_os = "dragonfly",
            target_os = "freebsd",
            target_os = "netbsd",
            target_os = "openbsd"
        )))]
        {
            execute_file_manager_action(
                action,
                |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
                |file| app.opener().reveal_item_in_dir(file),
                None::<fn(&Path) -> Result<PortalRevealFallbackOutcome, &'static str>>,
            )
        }
    })
    .await
    .map_err(|err| {
        open_file_manager_failed(path, format!("background opener task failed: {err}"))
    })?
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
    fn execute_file_manager_action_uses_portal_file_fd_semantics_and_never_calls_generic_open_path()
    {
        let temp = TempDir::new();
        let file = temp.0.join("EchoApplication.c");
        fs::write(&file, b"int main(void) { return 0; }\n").unwrap();

        // 1. Direct reveal succeeds -> neither generic open_dir nor portal fallback is invoked.
        let mut opened_dirs: Vec<PathBuf> = Vec::new();
        let mut revealed_files: Vec<PathBuf> = Vec::new();
        let mut portal_calls: Vec<PathBuf> = Vec::new();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |target| -> Result<(), &'static str> {
                revealed_files.push(target.to_path_buf());
                Ok(())
            },
            Some(
                |target: &Path| -> Result<PortalRevealFallbackOutcome, &'static str> {
                    portal_calls.push(target.to_path_buf());
                    Ok(PortalRevealFallbackOutcome::Success)
                },
            ),
        )
        .expect("direct reveal should succeed");
        assert_eq!(revealed_files, vec![file.clone()]);
        assert!(opened_dirs.is_empty());
        assert!(portal_calls.is_empty());

        // 2. Reveal fails with OpenURI error -> invokes portal OpenDirectory fallback and NEVER generic open_dir.
        opened_dirs.clear();
        portal_calls.clear();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files")
            },
            Some(
                |target: &Path| -> Result<PortalRevealFallbackOutcome, &'static str> {
                    portal_calls.push(target.to_path_buf());
                    Ok(PortalRevealFallbackOutcome::Success)
                },
            ),
        )
        .expect("portal OpenDirectory fallback should recover from broken upstream reveal");
        assert!(
            opened_dirs.is_empty(),
            "must never fall back to generic open_path"
        );
        assert_eq!(portal_calls, vec![file.clone()]);

        // 3. User cancels portal request (Response=1) -> distinct cancellation error, never Ok(()), never generic open_dir.
        opened_dirs.clear();
        let cancelled_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("org.freedesktop.portal.OpenURI failed") },
            Some(
                |_: &Path| -> Result<PortalRevealFallbackOutcome, &'static str> {
                    Ok(PortalRevealFallbackOutcome::Cancelled)
                },
            ),
        )
        .expect_err("cancelled portal request must not pretend Ok(())");
        assert!(opened_dirs.is_empty());
        let cancelled_rendered = cancelled_err.to_string();
        assert!(
            cancelled_rendered.contains(PORTAL_REQUEST_CANCELLED_MESSAGE),
            "{cancelled_rendered}"
        );
        assert!(
            !cancelled_rendered.contains("portal OpenDirectory fallback failed"),
            "cancellation must stay distinguishable from portal launch failures: {cancelled_rendered}"
        );

        // 4. Double failure (reveal + portal OpenDirectory failure/timeout) -> preserves both errors and target file path; still NEVER calls generic open_dir.
        opened_dirs.clear();
        let both_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.portal.OpenURI service unknown")
            },
            Some(
                |_: &Path| -> Result<PortalRevealFallbackOutcome, &'static str> {
                    Ok(PortalRevealFallbackOutcome::Failed(
                        "org.freedesktop.portal.OpenURI.OpenDirectory denied by desktop portal"
                            .to_owned(),
                    ))
                },
            ),
        )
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

        // 5. Fallback disabled (e.g. non-Linux/BSD) -> surfaces original reveal error directly.
        opened_dirs.clear();
        let no_fallback_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
            None::<fn(&Path) -> Result<PortalRevealFallbackOutcome, &'static str>>,
        )
        .expect_err("disabled fallback must surface original error");
        assert!(opened_dirs.is_empty());
        assert_eq!(
            key_of(&no_fallback_err),
            "backend.desktop.open_file_manager_failed"
        );
        assert!(no_fallback_err.to_string().contains("reveal failed"));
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
        execute_file_manager_action(
            FileManagerAction::RevealFile(target_file.clone()),
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
            Some(|file: &Path| {
                portal_dir::open_file_location_via_portal_with(file, |fd| -> Result<_, String> {
                    // Rename parent directory and plant a decoy executable right before portal IPC!
                    fs::rename(&src_dir, &moved_aside).map_err(|e| e.to_string())?;
                    fs::write(&src_dir, b"#!/bin/sh\necho swapped\n").map_err(|e| e.to_string())?;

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
                })
                .map(|_| PortalRevealFallbackOutcome::Success)
            }),
        )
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
        let fifo_err = execute_file_manager_action(
            FileManagerAction::RevealFile(target_file.clone()),
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("OpenURI ServiceUnknown") },
            Some(|file: &Path| {
                portal_dir::open_file_location_via_portal_with(file, |_fd| -> Result<_, String> {
                    portal_fd_calls += 1;
                    Ok(portal_dir::PortalRequestOutcome::Success)
                })
                .map(|_| PortalRevealFallbackOutcome::Success)
            }),
        )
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
    fn linux_portal_request_response_protocol_handles_success_cancel_fail_timeout_and_fast_race() {
        use std::sync::mpsc;
        use std::time::Duration;

        // XDG Request path sanitization rule (`:1.42` -> `1_42`).
        assert_eq!(
            portal_dir::expected_portal_request_path(":1.42", "autra_open_dir_9_0").unwrap(),
            "/org/freedesktop/portal/desktop/request/1_42/autra_open_dir_9_0"
        );
        assert!(portal_dir::expected_portal_request_path(":1.42", "bad-token!").is_err());

        // 1. Handle returned first, then async Response(0) arrives -> Success + connection closed.
        let mut closed = false;
        let outcome = portal_dir::run_portal_request_protocol(
            ":1.88",
            "tok_success",
            Duration::from_secs(2),
            |expected| {
                let (tx, rx) = mpsc::channel();
                let path = expected.to_owned();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(10));
                    let _ = tx.send(Ok(portal_dir::PortalResponseSignal {
                        path,
                        response_code: 0,
                    }));
                });
                Ok(rx)
            },
            |token| {
                assert_eq!(token, "tok_success");
                Ok("/org/freedesktop/portal/desktop/request/1_88/tok_success".to_owned())
            },
            || closed = true,
        )
        .unwrap();
        assert_eq!(outcome, portal_dir::PortalRequestOutcome::Success);
        assert!(closed);

        // 2. Response(1) -> Cancelled (explicitly distinguished from Success and Failed).
        let outcome_cancel = portal_dir::run_portal_request_protocol(
            ":1.88",
            "tok_cancel",
            Duration::from_secs(2),
            |expected| {
                let (tx, rx) = mpsc::channel();
                let _ = tx.send(Ok(portal_dir::PortalResponseSignal {
                    path: expected.to_owned(),
                    response_code: 1,
                }));
                Ok(rx)
            },
            |_| Ok("/org/freedesktop/portal/desktop/request/1_88/tok_cancel".to_owned()),
            || {},
        )
        .unwrap();
        assert_eq!(outcome_cancel, portal_dir::PortalRequestOutcome::Cancelled);

        // 3. Response(2) -> Failed.
        let outcome_fail = portal_dir::run_portal_request_protocol(
            ":1.88",
            "tok_fail",
            Duration::from_secs(2),
            |expected| {
                let (tx, rx) = mpsc::channel();
                let _ = tx.send(Ok(portal_dir::PortalResponseSignal {
                    path: expected.to_owned(),
                    response_code: 2,
                }));
                Ok(rx)
            },
            |_| Ok("/org/freedesktop/portal/desktop/request/1_88/tok_fail".to_owned()),
            || {},
        )
        .unwrap();
        match outcome_fail {
            portal_dir::PortalRequestOutcome::Failed(msg) => {
                assert!(msg.contains("response=2"), "{msg}");
            }
            other => panic!("expected Failed for response=2, got {other:?}"),
        }

        // 4. Bounded timeout when portal never emits Response -> Failed with timeout + closes connection.
        let mut timeout_closed = false;
        let (_keep_tx_alive, timeout_rx) = mpsc::channel();
        let outcome_timeout = portal_dir::run_portal_request_protocol(
            ":1.88",
            "tok_timeout",
            Duration::from_millis(35),
            |_| Ok(timeout_rx),
            |_| Ok("/org/freedesktop/portal/desktop/request/1_88/tok_timeout".to_owned()),
            || timeout_closed = true,
        )
        .unwrap();
        assert!(
            timeout_closed,
            "timeout must close connection to stop reader thread"
        );
        match outcome_timeout {
            portal_dir::PortalRequestOutcome::Failed(msg) => {
                assert!(msg.contains("timed out"), "{msg}");
            }
            other => panic!("expected Failed on timeout, got {other:?}"),
        }

        // 5. Fast-response race counterexample: Response(0) arrives BEFORE OpenDirectory returns,
        //    plus unrelated signal noise and legacy mismatched request handle path!
        use std::sync::atomic::AtomicBool;
        let (race_tx, race_rx) = mpsc::channel();
        let subscribed_first = AtomicBool::new(false);
        let legacy_actual_path =
            "/org/freedesktop/portal/desktop/request/1_88/legacy_override_handle".to_owned();
        let outcome_race = portal_dir::run_portal_request_protocol(
            ":1.88",
            "tok_race",
            Duration::from_secs(2),
            |_expected| {
                subscribed_first.store(true, Ordering::SeqCst);
                Ok(race_rx)
            },
            |_token| {
                assert!(
                    subscribed_first.load(Ordering::SeqCst),
                    "Response subscription MUST happen before OpenDirectory is called"
                );
                // Emit an unrelated signal AND the real Response(0) BEFORE OpenDirectory returns!
                race_tx
                    .send(Ok(portal_dir::PortalResponseSignal {
                        path: "/org/freedesktop/portal/desktop/request/1_88/other_request"
                            .to_owned(),
                        response_code: 2,
                    }))
                    .unwrap();
                race_tx
                    .send(Ok(portal_dir::PortalResponseSignal {
                        path: legacy_actual_path.clone(),
                        response_code: 0,
                    }))
                    .unwrap();
                Ok(legacy_actual_path.clone())
            },
            || {},
        )
        .unwrap();
        assert_eq!(outcome_race, portal_dir::PortalRequestOutcome::Success);
    }
}
