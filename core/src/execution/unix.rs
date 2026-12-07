use super::{ProcessResult, ProcessSpec, monotonic_ns};
use crate::message::LocalizedText;
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fmt::Write as FmtWrite;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

static NONCE: AtomicU64 = AtomicU64::new(0);

fn group_alive(pgid: i32) -> bool {
    // SAFETY: negative PID addresses only the registered cooperative group.
    if unsafe { libc::kill(-pgid, 0) != 0 } {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        // An outer subreaper may retain stopped members as zombies after a
        // nested supervisor dies. killpg(0) still sees them, but they cannot
        // execute. Unknown /proc state remains unconfirmed, never successful.
        let Ok(entries) = fs::read_dir("/proc") else {
            return true;
        };
        let mut observed = false;
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().parse::<u32>().is_err() {
                continue;
            }
            let Ok(stat) = fs::read_to_string(entry.path().join("stat")) else {
                continue;
            };
            let Some((_, fields)) = stat.rsplit_once(") ") else {
                continue;
            };
            let mut fields = fields.split_ascii_whitespace();
            let (Some(state), Some(_parent), Some(group)) =
                (fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            if group.parse::<i32>() == Ok(pgid) {
                observed = true;
                if state != "Z" && state != "X" {
                    return true;
                }
            }
        }
        !observed
    }
    #[cfg(not(target_os = "linux"))]
    true
}

fn signal_group(pgid: i32, signal: i32) {
    // SAFETY: the guardian mirrors only groups returned by its own supervisor.
    unsafe { libc::kill(-pgid, signal) };
}

fn private_directory() -> Result<PathBuf, LocalizedText> {
    for _ in 0..100 {
        let name = format!(
            "ecu-owner-{}-{}-{}",
            std::process::id(),
            monotonic_ns()?,
            NONCE.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(name);
        let mut builder = DirBuilder::new();
        builder.mode(0o700);
        match builder.create(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string().into()),
        }
    }
    Err(crate::product_message!(
        "backend.execution.owner_directory_failed"
    ))
}

fn owner_socket(directory: &Path) -> Result<(PathBuf, Option<File>), LocalizedText> {
    let socket = directory.join("owner.sock");
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd;
        use std::os::unix::ffi::OsStrExt;

        // Linux sockaddr_un permits at most 107 pathname bytes. Keep the
        // socket in its private directory, addressing it through a held fd.
        if socket.as_os_str().as_bytes().len() >= 108 {
            let descriptor = File::open(directory).map_err(|error| error.to_string())?;
            let address = PathBuf::from(format!(
                "/proc/{}/fd/{}/owner.sock",
                std::process::id(),
                descriptor.as_raw_fd()
            ));
            return Ok((address, Some(descriptor)));
        }
    }
    Ok((socket, None))
}

/// Sends one authenticated request on `stream` and reads the supervisor's reply.
fn converse(
    mut stream: UnixStream,
    token: &str,
    mut request: Value,
) -> Result<Value, LocalizedText> {
    request["token"] = Value::String(token.to_owned());
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| error.to_string())?;
    let mut bytes = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
    bytes.push(b'\n');
    stream
        .write_all(&bytes)
        .map_err(|error| error.to_string())?;
    let mut response = Vec::new();
    stream
        .take(1_048_577)
        .read_to_end(&mut response)
        .map_err(|error| error.to_string())?;
    if response.len() > 1_048_576 || response.last() != Some(&b'\n') {
        return Err(crate::product_message!(
            "backend.execution.response_incomplete"
        ));
    }
    serde_json::from_slice(&response).map_err(|error| error.to_string().into())
}

struct UnixInput {
    directory: PathBuf,
    path: PathBuf,
    file: Option<File>,
}

impl UnixInput {
    fn new() -> Result<Self, LocalizedText> {
        use std::os::unix::ffi::OsStrExt;
        let directory = private_directory()?;
        let path = directory.join("stdin.pipe");
        let mut input = Self {
            directory,
            path,
            file: None,
        };
        let name = std::ffi::CString::new(input.path.as_os_str().as_bytes())
            .map_err(|error| error.to_string())?;
        // SAFETY: a terminated private path and owner-only FIFO mode.
        if unsafe { libc::mkfifo(name.as_ptr(), 0o600) } != 0 {
            return Err(std::io::Error::last_os_error().to_string().into());
        }
        input.file = Some(
            OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(&input.path)
                .map_err(|error| error.to_string())?,
        );
        Ok(input)
    }

    fn registered_writer(&mut self) -> Result<(), LocalizedText> {
        // The registered, still-gated child already owns the read descriptor.
        // Remove our temporary reader so child exit produces EPIPE, not a FIFO
        // held alive by the sender itself.
        let writer = OpenOptions::new()
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&self.path)
            .map_err(|error| error.to_string())?;
        self.file = Some(writer);
        Ok(())
    }
}

impl Drop for UnixInput {
    fn drop(&mut self) {
        drop(self.file.take());
        for result in [fs::remove_file(&self.path), fs::remove_dir(&self.directory)] {
            if let Err(error) = result
                && error.kind() != std::io::ErrorKind::NotFound
            {
                eprintln!(
                    "{}",
                    crate::product_message!("backend.execution.stdin_cleanup_failed", "error" => error)
                );
            }
        }
    }
}

pub(super) struct UnixOwner {
    socket: PathBuf,
    _socket_directory: Option<File>,
    token: String,
    supervisor: Mutex<Option<Child>>,
    directory: Option<PathBuf>,
    groups: Mutex<HashMap<String, i32>>,
    cancelled: AtomicBool,
    registration: Mutex<()>,
}

impl UnixOwner {
    pub(super) fn start() -> Result<Arc<Self>, LocalizedText> {
        Self::start_with_inheritance(true, None)
    }

    pub(super) fn start_with_python(python: &Path) -> Result<Arc<Self>, LocalizedText> {
        Self::start_with_inheritance(true, Some(python))
    }

    #[cfg(all(test, feature = "native-tests"))]
    pub(super) fn start_fresh_for_test() -> Result<Arc<Self>, LocalizedText> {
        Self::start_with_inheritance(false, None)
    }

    fn start_with_inheritance(
        inherit: bool,
        executable: Option<&Path>,
    ) -> Result<Arc<Self>, LocalizedText> {
        if inherit
            && let (Some(socket), Some(token)) = (
                std::env::var_os("ECU_OWNER_SOCKET"),
                std::env::var_os("ECU_OWNER_TOKEN"),
            )
        {
            return Ok(Arc::new(Self {
                socket: PathBuf::from(socket),
                _socket_directory: None,
                token: token.to_string_lossy().into_owned(),
                supervisor: Mutex::new(None),
                directory: None,
                groups: Mutex::new(HashMap::new()),
                cancelled: AtomicBool::new(false),
                registration: Mutex::new(()),
            }));
        }
        let python = match executable {
            Some(path) => std::borrow::Cow::Borrowed(path),
            None => std::borrow::Cow::Owned(
                crate::target::ExecutionSettings::python_from_environment().ok_or_else(|| {
                    crate::product_message!("backend.execution.python_environment")
                })?,
            ),
        };
        if !python.is_absolute() || !python.is_file() {
            return Err(crate::product_message!(
                "backend.execution.python_environment_invalid"
            ));
        }
        Self::start_in_directory(python.as_ref(), private_directory()?)
    }

    const OWNER_SCRIPT: &'static str =
        include_str!("../../../tools/python/src/autosar_tooling/process/owner.py");
    const LAUNCH_SCRIPT: &'static str =
        include_str!("../../../tools/python/src/autosar_tooling/process/launch.py");

    fn start_in_directory(python: &Path, directory: PathBuf) -> Result<Arc<Self>, LocalizedText> {
        fs::write(directory.join("owner.py"), Self::OWNER_SCRIPT)
            .map_err(|error| error.to_string())?;
        fs::write(directory.join("launch.py"), Self::LAUNCH_SCRIPT)
            .map_err(|error| error.to_string())?;
        let (socket, socket_directory) = owner_socket(&directory)?;
        let mut entropy = [0u8; 32];
        File::open("/dev/urandom")
            .and_then(|mut source| source.read_exact(&mut entropy))
            .map_err(|error| crate::product_message!("backend.execution.capability_failed", "error" => error))?;
        let mut token = String::with_capacity(64);
        for byte in entropy {
            write!(&mut token, "{byte:02x}").map_err(|error| error.to_string())?;
        }
        let log_path = directory.join("supervisor.log");
        let log = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&log_path)
            .map_err(|error| error.to_string())?;
        let mut child = Command::new(python)
            .args(["-I", "-S"])
            .arg(directory.join("owner.py"))
            .arg("--socket")
            .arg(&socket)
            .arg("--guardian-pid")
            .arg(std::process::id().to_string())
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::from(
                log.try_clone().map_err(|error| error.to_string())?,
            ))
            .stderr(Stdio::from(log))
            .spawn()
            .map_err(|error| crate::product_message!("backend.execution.supervisor_start_failed", "error" => error))?;
        let handshake = child
            .stdin
            .take()
            .ok_or_else(|| crate::product_message!("backend.execution.supervisor_stdin_missing"))
            .and_then(|mut input| {
                input
                    .write_all(format!("{token}\n").as_bytes())
                    .map_err(|error| error.to_string().into())
            });
        if let Err(error) = handshake {
            let _ = child.kill();
            let _ = child.wait();
            return Err(LocalizedText::messages([
                crate::product_message!("backend.execution.capability_transfer_failed"),
                error,
            ]));
        }
        let started = Instant::now();
        // bind() publishes the socket before listen(), so only the authenticated
        // readiness reply, not the socket file, shows the supervisor is serving.
        let ready = loop {
            match UnixStream::connect(&socket) {
                Ok(stream) => break converse(stream, &token, json!({"op": "ready"})),
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused
                    ) => {}
                Err(error) => break Err(error.to_string().into()),
            }
            if child
                .try_wait()
                .map_err(|error| error.to_string())?
                .is_some()
            {
                return Err(
                    crate::product_message!("backend.execution.supervisor_failed", "log" => log_path.display()),
                );
            }
            if started.elapsed() >= Duration::from_secs(30) {
                child.kill().map_err(|error| error.to_string())?;
                child.wait().map_err(|error| error.to_string())?;
                return Err(
                    crate::product_message!("backend.execution.socket_not_ready", "path" => socket.display()),
                );
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        match ready {
            Ok(response) if response == json!({"op": "ready"}) => {}
            outcome => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(LocalizedText::messages([
                    crate::product_message!("backend.execution.supervisor_failed", "log" => log_path.display()),
                    outcome.map_or_else(|error| error, |response| response.to_string().into()),
                ]));
            }
        }
        Ok(Arc::new(Self {
            socket,
            _socket_directory: socket_directory,
            token,
            supervisor: Mutex::new(Some(child)),
            directory: Some(directory),
            groups: Mutex::new(HashMap::new()),
            cancelled: AtomicBool::new(false),
            registration: Mutex::new(()),
        }))
    }

    pub(super) fn cancel(&self) -> Result<(), LocalizedText> {
        self.cancelled.store(true, Ordering::Release);
        let _registration = self.registration.lock();
        let scopes: Vec<_> = self.groups.lock().keys().cloned().collect();
        let mut failure = None;
        for scope in scopes {
            match self.request(json!({"op": "close", "scope": scope, "reason": "cancelled"})) {
                Ok(result) if result["status"] != "cleanup_unconfirmed" => {}
                Ok(result) => {
                    failure = Some(
                        crate::product_message!("backend.execution.cleanup_unconfirmed", "result" => result),
                    )
                }
                Err(error) => failure = Some(error),
            }
        }
        failure.map_or(Ok(()), Err)
    }

    fn cleanup_mirror(&self) -> bool {
        let groups = self.groups.lock();
        for &pgid in groups.values() {
            signal_group(pgid, libc::SIGTERM);
        }
        let end = Instant::now() + Duration::from_secs(2);
        while Instant::now() < end && groups.values().any(|&pgid| group_alive(pgid)) {
            std::thread::sleep(Duration::from_millis(10));
        }
        for &pgid in groups.values() {
            if group_alive(pgid) {
                signal_group(pgid, libc::SIGKILL);
            }
        }
        !groups.values().any(|&pgid| group_alive(pgid))
    }

    fn exchange(&self, request: Value) -> Result<Value, LocalizedText> {
        let stream = UnixStream::connect(&self.socket).map_err(|error| error.to_string())?;
        converse(stream, &self.token, request)
    }

    pub(super) fn request(&self, request: Value) -> Result<Value, LocalizedText> {
        let response = self.exchange(request).map_err(|error| {
            let status = if self.cleanup_mirror() {
                "supervisor_failed"
            } else {
                "cleanup_unconfirmed"
            };
            LocalizedText::messages([crate::product_message!("backend.execution.supervisor_exchange_failed", "status" => status), error])
        })?;
        if response["op"] == "error" {
            return Err(match response["message"].as_str() {
                Some(message) => LocalizedText::evidence(message),
                None => crate::product_message!("backend.execution.supervisor_unknown_error"),
            });
        }
        if response["op"] == "closed"
            && response["status"] != "cleanup_unconfirmed"
            && let Some(scope) = response["scope"].as_str()
        {
            self.groups.lock().remove(scope);
        }
        Ok(response)
    }

    pub(super) fn spawn(
        self: &Arc<Self>,
        spec: &ProcessSpec,
        parent: Option<&str>,
    ) -> Result<UnixProcess, LocalizedText> {
        let _registration = self.registration.lock();
        if self.cancelled.load(Ordering::Acquire) {
            return Err(crate::product_message!("backend.execution.owner_cancelled"));
        }
        let argv: Vec<_> = spec
            .argv
            .iter()
            .map(|item| {
                item.to_str()
                    .ok_or_else(|| crate::product_message!("backend.execution.argv_utf8"))
            })
            .collect::<Result<_, _>>()?;
        let mut env: HashMap<String, String> = std::env::vars_os()
            .map(|(key, value)| {
                Ok((
                    key.into_string()
                        .map_err(|_| crate::product_message!("backend.execution.env_name_utf8"))?,
                    value
                        .into_string()
                        .map_err(|_| crate::product_message!("backend.execution.env_value_utf8"))?,
                ))
            })
            .collect::<Result<_, LocalizedText>>()?;
        for (key, value) in &spec.env {
            env.insert(
                key.to_str()
                    .ok_or_else(|| crate::product_message!("backend.execution.env_name_utf8"))?
                    .to_owned(),
                value
                    .to_str()
                    .ok_or_else(|| crate::product_message!("backend.execution.env_value_utf8"))?
                    .to_owned(),
            );
        }
        let inherited_parent = if self.supervisor.lock().is_none() {
            std::env::var("ECU_OWNER_SCOPE").ok()
        } else {
            None
        };
        let input = if spec.stdin_stream {
            Some(UnixInput::new()?)
        } else {
            None
        };
        let response = self.request(json!({
            "op": "reserve", "parent": parent.or(inherited_parent.as_deref()),
            "deadline_ns": spec.deadline_ns, "argv": argv, "cwd": spec.cwd,
            "env": env, "log_directory": spec.log_directory,
            "stdin_file": input.as_ref().map(|input| &input.path),
            "stdin_fifo": spec.stdin_stream,
            "completion": spec.completion,
        }))?;
        if response["op"] != "registered" {
            return Err(
                crate::product_message!("backend.execution.registration_expected", "response" => response),
            );
        }
        let scope = response["scope"]
            .as_str()
            .ok_or_else(|| crate::product_message!("backend.execution.scope_missing"))?
            .to_owned();
        let pid = response["pid"]
            .as_u64()
            .ok_or_else(|| crate::product_message!("backend.execution.pid_missing"))?
            as u32;
        let pgid = response["pgid"]
            .as_i64()
            .ok_or_else(|| crate::product_message!("backend.execution.pgid_missing"))?
            as i32;
        self.groups.lock().insert(scope.clone(), pgid);
        if self.cancelled.load(Ordering::Acquire) {
            self.request(json!({"op": "close", "scope": scope, "reason": "cancelled"}))?;
            return Err(crate::product_message!(
                "backend.execution.cancelled_before_release"
            ));
        }
        let mut process =
            UnixProcess {
                owner: Arc::clone(self),
                scope,
                pid,
                pgid,
                stdout: PathBuf::from(response["stdout"].as_str().ok_or_else(|| {
                    crate::product_message!("backend.execution.stdout_path_missing")
                })?),
                stderr: PathBuf::from(response["stderr"].as_str().ok_or_else(|| {
                    crate::product_message!("backend.execution.stderr_path_missing")
                })?),
                input,
                deadline_ns: response["deadline_ns"].as_u64().ok_or_else(|| {
                    crate::product_message!("backend.execution.owner_deadline_missing")
                })?,
                finished: false,
            };
        if let Some(input) = &mut process.input {
            input.registered_writer()?;
        }
        if let Err(error) = self.request(json!({"op": "release", "scope": process.scope})) {
            let _ =
                self.request(json!({"op": "close", "scope": process.scope, "reason": "cancelled"}));
            return Err(error);
        }
        Ok(process)
    }
    #[cfg(all(test, feature = "native-tests"))]
    pub(super) fn kill_supervisor_for_test(&self) -> Result<(), LocalizedText> {
        let mut supervisor = self.supervisor.lock();
        let child = supervisor
            .as_mut()
            .ok_or_else(|| crate::product_message!("backend.execution.test_supervisor_missing"))?;
        child.kill().map_err(|error| error.to_string())?;
        child.wait().map_err(|error| error.to_string())?;
        Ok(())
    }

    #[cfg(all(test, feature = "native-tests"))]
    pub(super) fn remove_failed_test_logs(&self) {
        if let Some(directory) = &self.directory {
            let _ = fs::remove_dir_all(directory);
        }
    }
}

impl Drop for UnixOwner {
    fn drop(&mut self) {
        if let Some(mut child) = self.supervisor.lock().take() {
            let closed = self
                .request(json!({"op": "shutdown"}))
                .is_ok_and(|response| response["status"] == "closed");
            let end = Instant::now() + Duration::from_secs(3);
            while child.try_wait().ok().flatten().is_none() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(10));
            }
            if child.try_wait().ok().flatten().is_none() {
                let _ = child.kill();
                let _ = child.wait();
            }
            if closed && let Some(directory) = &self.directory {
                let _ = fs::remove_dir_all(directory);
            }
        }
    }
}

pub(super) struct UnixProcess {
    owner: Arc<UnixOwner>,
    scope: String,
    pid: u32,
    pgid: i32,
    stdout: PathBuf,
    stderr: PathBuf,
    input: Option<UnixInput>,
    deadline_ns: u64,
    finished: bool,
}

impl UnixProcess {
    pub(super) fn stdout_path(&self) -> &std::path::Path {
        &self.stdout
    }

    pub(super) fn stderr_path(&self) -> &std::path::Path {
        &self.stderr
    }

    pub(super) fn is_running(&mut self) -> Result<bool, LocalizedText> {
        if self.finished {
            return Ok(false);
        }
        let response = self
            .owner
            .request(json!({"op": "closed", "scope": self.scope}))?;
        match response["op"].as_str() {
            Some("running") => Ok(true),
            Some("closed") => {
                self.finished = true;
                Ok(false)
            }
            _ => Err(
                crate::product_message!("backend.execution.unexpected_owner_status", "response" => response),
            ),
        }
    }

    pub(super) fn close_stdin(&mut self) {
        if let Some(input) = &mut self.input {
            drop(input.file.take());
        }
    }

    pub(super) fn write_stdin(&mut self, bytes: &[u8]) -> Result<(), LocalizedText> {
        if self.finished {
            return Err(crate::product_message!(
                "backend.execution.already_completed"
            ));
        }
        let mut offset = 0;
        while offset < bytes.len() {
            if monotonic_ns()? >= self.deadline_ns {
                self.cancel()?;
                return Err(crate::product_message!("backend.execution.stdin_deadline"));
            }
            let result = self
                .input
                .as_mut()
                .and_then(|input| input.file.as_mut())
                .ok_or_else(|| crate::product_message!("backend.execution.stdin_closed"))?
                .write(&bytes[offset..]);
            match result {
                Ok(0) => {
                    return Err(crate::product_message!(
                        "backend.execution.stdin_closed_during_write"
                    ));
                }
                Ok(written) => offset += written,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(1));
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                Err(error) => return Err(error.to_string().into()),
            }
        }
        Ok(())
    }

    fn result(&self, response: &Value) -> Result<ProcessResult, LocalizedText> {
        Ok(ProcessResult {
            scope: self.scope.clone(),
            pid: self.pid,
            pgid: Some(self.pgid),
            status: super::ProcessStatus::from_owner(response["status"].as_str().ok_or_else(
                || crate::product_message!("backend.execution.closure_status_missing"),
            )?)?,
            exit_code: response["exit_code"].as_i64().map(|value| value as i32),
            stdout: self.stdout.clone(),
            stderr: self.stderr.clone(),
            descendants_reclaimed: response["descendants_reclaimed"].as_bool().ok_or_else(
                || crate::product_message!("backend.execution.cleanup_result_missing"),
            )?,
        })
    }

    pub(super) fn wait(&mut self) -> Result<ProcessResult, LocalizedText> {
        loop {
            let response = self
                .owner
                .request(json!({"op": "closed", "scope": self.scope}))?;
            match response["op"].as_str() {
                Some("closed") => {
                    self.finished = true;
                    return self.result(&response);
                }
                Some("running") => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    return Err(
                        crate::product_message!("backend.execution.unexpected_owner_status", "response" => response),
                    );
                }
            }
        }
    }

    pub(super) fn cancel(&mut self) -> Result<ProcessResult, LocalizedText> {
        let response = self.owner.request(json!({
            "op": "close", "scope": self.scope, "reason": "cancelled"
        }))?;
        self.finished = true;
        self.result(&response)
    }
}

impl Drop for UnixProcess {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.cancel();
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod socket_tests {
    use super::*;
    use std::os::unix::net::UnixListener;

    struct Directory(PathBuf);

    impl Drop for Directory {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn private_socket_connects_with_a_long_temporary_directory() {
        let root = Directory(private_directory().unwrap());
        let directory = root.0.join("long-temporary-directory-".repeat(6));
        DirBuilder::new().mode(0o700).create(&directory).unwrap();
        assert!(UnixListener::bind(directory.join("owner.sock")).is_err());

        let (address, descriptor) = owner_socket(&directory).unwrap();
        assert!(descriptor.is_some());
        let listener = UnixListener::bind(&address).unwrap();
        let mut sender = UnixStream::connect(&address).unwrap();
        sender.write_all(b"probe").unwrap();
        let (mut receiver, _) = listener.accept().unwrap();
        let mut received = [0; 5];
        receiver.read_exact(&mut received).unwrap();
        assert_eq!(&received, b"probe");
        assert!(directory.join("owner.sock").exists());
    }

    #[cfg(feature = "native-tests")]
    #[test]
    fn owner_start_waits_for_the_listening_authenticated_supervisor() {
        use std::os::unix::fs::PermissionsExt;

        let root = Directory(private_directory().unwrap());
        let python = crate::target::ExecutionSettings::python_from_environment()
            .expect("Python interpreter");
        // Runs the delivered supervisor with listen() delayed after bind().
        let delayed = root.0.join("delayed-python");
        fs::write(
            &delayed,
            format!(
                "#!{} -IS\n\
                 import runpy, socket, sys, time\n\
                 listen = socket.socket.listen\n\
                 socket.socket.listen = lambda self, *args: (time.sleep(0.3), listen(self, *args))[1]\n\
                 owner = sys.argv[3]\n\
                 sys.argv = [owner, *sys.argv[4:]]\n\
                 sys.path.insert(0, owner.rsplit('/', 2)[0])\n\
                 runpy.run_path(owner, run_name='__main__')\n",
                python.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&delayed, fs::Permissions::from_mode(0o700)).unwrap();
        let directory = root.0.join("owner");
        DirBuilder::new().mode(0o700).create(&directory).unwrap();
        let owner = UnixOwner::start_in_directory(&delayed, directory).unwrap();
        let spec = ProcessSpec::for_duration(
            vec![
                python.into_os_string(),
                "-I".into(),
                "-S".into(),
                "-c".into(),
                "print('authenticated-ready')".into(),
            ],
            root.0.clone(),
            Vec::new(),
            Duration::from_secs(8),
            root.0.clone(),
        )
        .unwrap();
        let result = owner.spawn(&spec, None).unwrap().wait().unwrap();
        assert!(result.success(), "{result:?}");
        assert_eq!(
            fs::read_to_string(result.stdout).unwrap().trim(),
            "authenticated-ready"
        );
    }

    #[cfg(feature = "native-tests")]
    #[test]
    fn owner_runs_a_child_and_releases_its_long_path_socket_lease() {
        use std::os::fd::AsRawFd;

        let root = Directory(private_directory().unwrap());
        let directory = root.0.join("long-temporary-directory-".repeat(6));
        DirBuilder::new().mode(0o700).create(&directory).unwrap();
        let python = crate::target::ExecutionSettings::python_from_environment()
            .expect("Python interpreter");
        let owner = UnixOwner::start_in_directory(&python, directory.clone()).unwrap();
        let descriptor = owner._socket_directory.as_ref().expect("long-path lease");
        let descriptor_path = PathBuf::from(format!(
            "/proc/{}/fd/{}",
            std::process::id(),
            descriptor.as_raw_fd()
        ));
        assert_eq!(fs::read_link(&descriptor_path).unwrap(), directory);
        let spec = ProcessSpec::for_duration(
            vec![
                python.into_os_string(),
                "-I".into(),
                "-S".into(),
                "-c".into(),
                "print('owned child')".into(),
            ],
            root.0.clone(),
            Vec::new(),
            Duration::from_secs(8),
            root.0.clone(),
        )
        .unwrap();
        let mut process = owner.spawn(&spec, None).unwrap();
        let result = process.wait().unwrap();
        assert!(result.success(), "{result:?}");
        assert_eq!(
            fs::read_to_string(result.stdout).unwrap().trim(),
            "owned child"
        );
        drop(process);
        drop(owner);
        assert!(!directory.exists());
        assert_ne!(
            fs::read_link(&descriptor_path).ok().as_ref(),
            Some(&directory)
        );
    }
}
