use super::{CompletionPolicy, ProcessOwner, ProcessSpec, ProcessStatus, run_bounded};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

static FIXTURE_NONCE: AtomicU64 = AtomicU64::new(0);

/// Real child process used by the owner tests (`tests/python/process/probe.py`).
fn probe() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("workspace root")
        .join("tests/python/process/probe.py")
}

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "autosar-native-owner-{}-{}-{}",
            std::process::id(),
            super::monotonic_ns().expect("monotonic clock"),
            FIXTURE_NONCE.fetch_add(1, Ordering::Relaxed),
        ));
        std::fs::create_dir(&path).expect("private fixture directory");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
                .expect("private fixture permissions");
        }
        Self(path)
    }

    fn spec(&self, kind: &str, duration: Duration) -> ProcessSpec {
        let python = crate::target::ExecutionSettings::python_from_environment()
            .expect("Python interpreter on PATH or AUTOSAR_PYTHON")
            .into_os_string();
        let argv: Vec<OsString> = [
            python,
            probe().into_os_string(),
            "descendant".into(),
            "--pid-file".into(),
            self.0.join("pids.txt").into_os_string(),
            "--kind".into(),
            kind.into(),
        ]
        .into();
        let scripts = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("workspace root")
            .join("tools/python/src");
        ProcessSpec::for_duration(
            argv,
            scripts.clone(),
            vec![("PYTHONPATH".into(), scripts.into_os_string())],
            duration,
            self.0.clone(),
        )
        .expect("valid spec")
    }

    fn stdin_spec(&self, kind: &str, duration: Duration) -> ProcessSpec {
        let python = crate::target::ExecutionSettings::python_from_environment()
            .expect("Python interpreter on PATH or AUTOSAR_PYTHON")
            .into_os_string();
        let mut spec = ProcessSpec::for_duration(
            vec![
                python,
                "-I".into(),
                "-S".into(),
                probe().into_os_string(),
                "stdin".into(),
                "--kind".into(),
                kind.into(),
            ],
            self.0.clone(),
            Vec::new(),
            duration,
            self.0.clone(),
        )
        .unwrap();
        spec.stdin_stream = true;
        spec
    }

    fn descendants(&self) -> Vec<u32> {
        std::fs::read_to_string(self.0.join("pids.txt"))
            .expect("probe registered descendants")
            .lines()
            .filter_map(|line| line.split_ascii_whitespace().nth(1))
            .map(|pid| pid.parse().expect("decimal PID"))
            .collect()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if std::thread::panicking() {
            eprintln!("scratch retained at {}", self.0.display());
        } else {
            std::fs::remove_dir_all(&self.0).expect("fixture outputs closed");
        }
    }
}

#[cfg(unix)]
fn alive(pid: u32) -> bool {
    #[cfg(target_os = "linux")]
    if let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat"))
        && stat.rsplit_once(") ").is_some_and(|(_, fields)| {
            matches!(fields.split_ascii_whitespace().next(), Some("Z" | "X"))
        })
    {
        return false;
    }
    // SAFETY: signal zero reads existence of a fixture-owned process.
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

#[cfg(windows)]
fn alive(pid: u32) -> bool {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn WaitForSingleObject(handle: *mut c_void, millis: u32) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    // SAFETY: only fixture PID is opened with SYNCHRONIZE; handle is closed.
    let handle = unsafe { OpenProcess(0x0010_0000, 0, pid) };
    if handle.is_null() {
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(87) {
            return false;
        }
        panic!("Cannot inspect fixture PID {pid}: {error}");
    }
    let outcome = unsafe { WaitForSingleObject(handle, 0) };
    unsafe { CloseHandle(handle) };
    assert_ne!(outcome, 0xFFFF_FFFF, "Cannot wait for fixture PID {pid}");
    outcome == 0x102
}

fn assert_descendants_gone(fixture: &Fixture, count: usize) {
    let pids = fixture.descendants();
    assert!(
        pids.len() >= count,
        "expected {count} fixture PIDs, got {pids:?}"
    );
    assert_pids_gone(&pids);
}

fn assert_pids_gone(pids: &[u32]) {
    // Windows Job accounting can become inactive before the terminated process
    // object is signaled. Use the same bounded reap window for every PID.
    let end = std::time::Instant::now() + Duration::from_secs(2);
    for &pid in pids {
        while alive(pid) && std::time::Instant::now() < end {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!alive(pid), "fixture PID {pid} survived scope close");
    }
}

#[cfg(windows)]
fn job_evidence(result: &super::ProcessResult) -> Vec<serde_json::Value> {
    std::fs::read_to_string(result.stderr.with_file_name("windows-job.jsonl"))
        .expect("Job evidence in the ordinary owned capture")
        .lines()
        .map(|line| serde_json::from_str(line).expect("complete evidence record"))
        .collect()
}

#[cfg(windows)]
fn assert_job_evidence(result: &super::ProcessResult, orphan_pids: &[u32]) {
    let records = job_evidence(result);
    let assigned = &records[0];
    assert_eq!(assigned["phase"], "assigned");
    assert_eq!(assigned["owner_pid"], std::process::id());
    assert_eq!(assigned["root_pid"], result.pid);
    assert_eq!(assigned["root"]["in_job"], true);
    assert_eq!(assigned["root"]["wait"], 258); // still suspended, never executed
    assert!(assigned["root"]["created_100ns"].as_u64().unwrap() > 0);
    assert!(
        assigned["root"]["image"]
            .as_str()
            .unwrap()
            .contains("python")
    );
    assert_eq!(assigned["cpu"]["error"], serde_json::Value::Null);
    assert!(
        assigned["cpu"]["idle_kernel_user_100ns"][1]
            .as_u64()
            .unwrap()
            > 0
    );
    let root_exit = records
        .iter()
        .find(|record| record["phase"] == "root_exited")
        .unwrap();
    assert_eq!(root_exit["root"]["wait"], 0);
    assert_eq!(root_exit["root"]["exit_code"], result.exit_code.unwrap());
    assert!(root_exit["root"]["exited_100ns"].as_u64().unwrap() > 0);
    assert_eq!(
        root_exit["root"]["created_100ns"],
        assigned["root"]["created_100ns"]
    );
    let before = records
        .iter()
        .find(|record| record["phase"] == "before_stop")
        .unwrap();
    assert_eq!(before["list_complete"], true);
    // The probe parent has exited; on Windows its venv launcher can be a
    // separate root PID. Only the recorded child and leaf are live orphans.
    for pid in orphan_pids.iter().skip(1) {
        let member = before["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|member| member["pid"] == *pid)
            .expect("live orphan identity before cleanup");
        assert_eq!(member["in_job"], true);
        assert_eq!(member["wait"], 258);
        assert!(member["created_100ns"].as_u64().unwrap() > 0);
        assert!(
            member["image"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("python")
        );
        let extra = &member["system_snapshot"];
        assert_eq!(extra["created_100ns"], member["created_100ns"]);
        assert!(extra["parent_pid"].as_u64().unwrap() > 0);
        assert!(
            extra["image"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("python")
        );
        assert!(!extra["threads"].as_array().unwrap().is_empty());
        assert!(
            extra["threads"]
                .as_array()
                .unwrap()
                .iter()
                .any(|thread| thread["state"] == 5 && thread["wait_reason"].is_u64())
        );
    }
    let stopped = records
        .iter()
        .find(|record| record["phase"] == "stopped")
        .unwrap();
    assert_eq!(stopped["accounting"]["active"], 0);
    assert_eq!(stopped["list_complete"], true);
    assert!(stopped["members"].as_array().unwrap().is_empty());
    // The historical stopped sample may precede process signaling. Confirm
    // final reclamation in the existing two-second window, excluding PID reuse.
    let end = std::time::Instant::now() + Duration::from_secs(2);
    for identity in stopped["previously_observed"].as_array().unwrap() {
        loop {
            let current =
                super::windows_job::inspect_identity(identity["pid"].as_u64().unwrap() as u32);
            if current["open_error"] == 87
                || current["created_100ns"].as_u64().is_some_and(|created| {
                    Some(created) != identity["expected_created_100ns"].as_u64()
                })
                || current["wait"] == 0
            {
                break;
            }
            assert!(
                std::time::Instant::now() < end,
                "observed identity remains live: {identity}; {current}"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    let completed = records.last().unwrap();
    assert_eq!(completed["phase"], "result");
    assert_eq!(completed["scope"], result.scope);
    assert_eq!(completed["status"], format!("{:?}", result.status));
    assert_eq!(completed["exit_code"], result.exit_code.unwrap());
    assert_eq!(
        completed["descendants_reclaimed"],
        result.descendants_reclaimed
    );
}

#[test]
fn normal_and_nonzero_preserve_logs_and_exit_code() {
    let fixture = Fixture::new();
    let result = run_bounded(fixture.spec("normal", Duration::from_secs(8))).unwrap();
    assert_eq!(result.status, ProcessStatus::Exited);
    assert_eq!(result.exit_code, Some(0));
    assert!(!result.descendants_reclaimed);
    assert_descendants_gone(&fixture, 3);
    #[cfg(windows)]
    assert!(!result.stderr.with_file_name("windows-job.jsonl").exists());

    let result = run_bounded(fixture.spec("fail", Duration::from_secs(8))).unwrap_err();
    assert!(result.to_string().contains("exit_code=Some(7)"), "{result}");
    assert!(result.to_string().contains("stderr.log"), "{result}");
    assert!(result.to_string().contains("probe.py"), "{result}");
    assert!(result.to_string().contains("command=["), "{result}");
    let cwd = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("tools/python/src");
    assert!(
        result
            .to_string()
            .contains(&format!("cwd={}", cwd.display())),
        "{result}"
    );
    assert!(result.to_string().contains("fail"), "{result}");
    assert!(
        result
            .to_string()
            .contains(&fixture.0.display().to_string()),
        "{result}"
    );
    // The failure carries the captured output, not only paths to scratch logs.
    assert!(
        result.to_string().contains("probe failure on stderr"),
        "{result}"
    );
}

#[test]
fn parent_first_and_timeout_close_the_registered_tree() {
    for (kind, duration, expected) in [
        (
            "parent-first",
            Duration::from_secs(8),
            ProcessStatus::OrphanedMembers,
        ),
        // Three interpreter processes have a five-second registration bound.
        // A sub-second host deadline can expire before the leaf exists.
        ("hang", Duration::from_secs(8), ProcessStatus::Timeout),
    ] {
        let fixture = Fixture::new();
        let owner = ProcessOwner::new().unwrap();
        let mut process = owner.spawn(fixture.spec(kind, duration), None).unwrap();
        let result = process.wait().unwrap();
        assert_eq!(result.status, expected, "{kind}");
        if kind == "parent-first" {
            assert_eq!(result.exit_code, Some(0));
            assert!(result.descendants_reclaimed);
            #[cfg(windows)]
            assert_job_evidence(&result, &fixture.descendants());
        }
        assert_descendants_gone(&fixture, 3);
    }
}

#[test]
fn tool_completion_reclaims_members_preserves_exit_and_keeps_sibling_alive() {
    for (kind, exit_code) in [("parent-first", 0), ("parent-first-fail", 7)] {
        let owner = ProcessOwner::new().unwrap();
        let sibling_fixture = Fixture::new();
        let mut sibling = owner
            .spawn(sibling_fixture.spec("hang", Duration::from_secs(15)), None)
            .unwrap();
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while sibling_fixture.descendants_if_present().len() < 3 && std::time::Instant::now() < end
        {
            std::thread::sleep(Duration::from_millis(10));
        }
        let sibling_pids = sibling_fixture.descendants();
        assert!(sibling_pids.len() >= 3);
        let fixture = Fixture::new();
        let mut spec = fixture.spec(kind, Duration::from_secs(8));
        spec.completion = CompletionPolicy::CloseTreeOnExit;
        let result = owner.spawn(spec, None).unwrap().wait().unwrap();
        assert_eq!(result.status, ProcessStatus::Exited);
        assert_eq!(result.exit_code, Some(exit_code));
        assert_eq!(result.success(), exit_code == 0);
        assert!(result.descendants_reclaimed);
        #[cfg(windows)]
        {
            assert_job_evidence(&result, &fixture.descendants());
            assert!(
                !sibling
                    .stdout_path()
                    .with_file_name("windows-job.jsonl")
                    .exists()
            );
        }
        assert_descendants_gone(&fixture, 3);
        assert!(sibling_pids.iter().all(|&pid| alive(pid)));
        let cancelled = sibling.cancel().unwrap();
        assert_eq!(cancelled.status, ProcessStatus::Cancelled);
        #[cfg(windows)]
        assert_ne!(
            job_evidence(&result)[0]["job_handle"],
            job_evidence(&cancelled)[0]["job_handle"]
        );
        assert_pids_gone(&sibling_pids);
    }
}

#[cfg(windows)]
#[test]
fn reused_owner_releases_jobs_after_completion_and_drop() {
    let owner = ProcessOwner::new().unwrap();
    let fixture = Fixture::new();
    let spawn = || {
        owner
            .spawn(fixture.spec("normal", Duration::from_secs(8)), None)
            .unwrap()
    };
    let mut completed = spawn();
    assert!(completed.wait().unwrap().success());
    assert!(owner.jobs.lock()[0].upgrade().is_none());
    assert!(!completed.is_running().unwrap());
    assert!(completed.wait().is_err());

    let next = spawn();
    assert_eq!(owner.jobs.lock().len(), 1);
    assert!(owner.jobs.lock()[0].upgrade().is_some());
    drop(next);
    assert!(owner.jobs.lock()[0].upgrade().is_none());
}

#[test]
fn root_cancel_closes_its_scopes_and_rejects_launch_without_touching_other_owner() {
    let owner = ProcessOwner::new().unwrap();
    let independent = ProcessOwner::new().unwrap();
    let first = Fixture::new();
    let second = Fixture::new();
    let other = Fixture::new();
    let mut first_process = owner
        .spawn(first.spec("hang", Duration::from_secs(15)), None)
        .unwrap();
    let mut second_process = owner
        .spawn(second.spec("hang", Duration::from_secs(15)), None)
        .unwrap();
    let mut other_process = independent
        .spawn(other.spec("hang", Duration::from_secs(15)), None)
        .unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(5);
    while [
        first.descendants_if_present(),
        second.descendants_if_present(),
        other.descendants_if_present(),
    ]
    .iter()
    .any(|pids| pids.len() < 3)
        && std::time::Instant::now() < end
    {
        std::thread::sleep(Duration::from_millis(10));
    }
    let other_pids = other.descendants();
    assert!(other_pids.len() >= 3);
    owner.cancel().unwrap();
    assert_eq!(
        first_process.wait().unwrap().status,
        ProcessStatus::Cancelled
    );
    assert_eq!(
        second_process.wait().unwrap().status,
        ProcessStatus::Cancelled
    );
    assert_descendants_gone(&first, 3);
    assert_descendants_gone(&second, 3);
    assert!(other_pids.iter().all(|&pid| alive(pid)));
    let rejected = Fixture::new();
    assert!(
        owner
            .spawn(rejected.spec("normal", Duration::from_secs(8)), None)
            .is_err()
    );
    assert!(!rejected.0.join("pids.txt").exists());
    independent.cancel().unwrap();
    assert_eq!(
        other_process.wait().unwrap().status,
        ProcessStatus::Cancelled
    );
    assert_pids_gone(&other_pids);
}

#[test]
fn cancel_and_nested_scopes_close_without_stale_members() {
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner
        .spawn(fixture.spec("hang", Duration::from_secs(8)), None)
        .unwrap();
    let sibling_fixture = Fixture::new();
    let mut sibling = owner
        .spawn(sibling_fixture.spec("normal", Duration::from_secs(8)), None)
        .unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(5);
    while fixture.descendants_if_present().len() < 3 && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    let result = process.cancel().unwrap();
    assert_eq!(
        result.status,
        ProcessStatus::Cancelled,
        "{result:?}\n{}",
        result.output_tail()
    );
    assert_descendants_gone(&fixture, 3);
    assert!(sibling.wait().unwrap().success());
    assert_descendants_gone(&sibling_fixture, 3);

    let nested = Fixture::new();
    let result = run_bounded(nested.spec("nested", Duration::from_secs(8))).unwrap();
    assert_eq!(result.status, ProcessStatus::Exited);
    assert_descendants_gone(&nested, 2);
}

#[test]
fn rejected_registration_never_executes_a_command() {
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let mut spec = fixture.spec("normal", Duration::from_secs(8));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let public = fixture.0.join("public");
        std::fs::create_dir(&public).unwrap();
        std::fs::set_permissions(&public, std::fs::Permissions::from_mode(0o755)).unwrap();
        spec.log_directory = public;
    }
    #[cfg(windows)]
    {
        spec.argv[0] = fixture.0.join("missing-executable.exe").into_os_string();
    }
    assert!(owner.spawn(spec, None).is_err());
    assert!(!fixture.0.join("pids.txt").exists());
}

#[cfg(unix)]
#[test]
fn unexpected_supervisor_death_closes_guardian_mirror() {
    let fixture = Fixture::new();
    let owner = ProcessOwner {
        owner: super::unix::UnixOwner::start_fresh_for_test().unwrap(),
    };
    let root = std::sync::Arc::clone(&owner.owner);
    let mut process = owner
        .spawn(fixture.spec("hang", Duration::from_secs(8)), None)
        .unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(5);
    while fixture.descendants_if_present().len() < 3 && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    root.kill_supervisor_for_test().unwrap();
    let failure = process.wait().unwrap_err();
    assert!(
        failure.to_string().contains("supervisor_failed"),
        "{failure}"
    );
    assert_descendants_gone(&fixture, 3);
    drop(process);
    drop(owner);
    root.remove_failed_test_logs();
}

#[cfg(unix)]
#[test]
fn unregistered_escape_never_reports_a_clean_tree() {
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner
        .spawn(fixture.spec("escape", Duration::from_secs(8)), None)
        .unwrap();
    let result = process.wait();
    let records = std::fs::read_to_string(fixture.0.join("pids.txt")).unwrap();
    let escape_pid: i32 = records
        .lines()
        .find_map(|line| line.strip_prefix("escape "))
        .and_then(|record| record.split_ascii_whitespace().next())
        .unwrap()
        .parse()
        .unwrap();
    // SAFETY: the fixture records this deliberately non-cooperative process.
    unsafe { libc::kill(escape_pid, libc::SIGKILL) };
    assert_eq!(result.unwrap().status, ProcessStatus::CleanupUnconfirmed);
}

impl Fixture {
    fn descendants_if_present(&self) -> Vec<u32> {
        if self.0.join("pids.txt").exists() {
            self.descendants()
        } else {
            Vec::new()
        }
    }
}

#[test]
fn interactive_stdin_preserves_binary_bytes_and_eof_closes_the_child() {
    use sha2::{Digest, Sha256};
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner
        .spawn(fixture.stdin_spec("hash", Duration::from_secs(10)), None)
        .unwrap();
    let bytes: Vec<u8> = (0..131_079).map(|value| (value % 251) as u8).collect();
    for chunk in bytes.chunks(8191) {
        process.write_stdin(chunk).unwrap();
    }
    process.close_stdin();
    let result = process.wait().unwrap();
    assert!(result.success(), "{result:?}");
    let output = std::fs::read_to_string(result.stdout).unwrap();
    let lines: Vec<_> = output.lines().collect();
    let actual_pid = lines[0].parse::<u32>().unwrap();
    assert_eq!(lines[1], hex::encode(Sha256::digest(bytes)));
    assert_pids_gone(&[actual_pid, result.pid]);
}

fn wait_for_stdout_pid(output: &Path, timeout: Duration) -> u32 {
    let deadline = std::time::Instant::now() + timeout;
    loop {
        if let Ok(content) = std::fs::read_to_string(output)
            && let Some((first_line, _)) = content.split_once('\n')
        {
            return first_line.trim().parse::<u32>().unwrap_or_else(|error| {
                panic!(
                    "expected decimal PID in {}: {content:?} ({error})",
                    output.display()
                )
            });
        }
        assert!(
            std::time::Instant::now() < deadline,
            "child did not flush its PID to {} within {timeout:?}",
            output.display()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn blocked_interactive_stdin_obeys_the_absolute_deadline_and_closes_its_pid() {
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let start = std::time::Instant::now();
    let mut process = owner
        .spawn(fixture.stdin_spec("hang", Duration::from_secs(5)), None)
        .unwrap();
    let output = process.stdout_path().to_path_buf();
    // Wait for the child to start and flush its PID before exercising the
    // blocked stdin write so slow runner startup cannot race the deadline.
    let pid = wait_for_stdout_pid(&output, Duration::from_secs(4));
    assert!(
        alive(pid),
        "child PID {pid} should be alive before blocked stdin write"
    );
    let error = process.write_stdin(&vec![0x41u8; 262_144]).unwrap_err();
    #[cfg(unix)]
    assert!(
        matches!(
            &error,
            crate::message::LocalizedText::Message(message)
                if message.key == "backend.execution.stdin_deadline"
        ),
        "expected blocked stdin deadline error, got: {error:?}"
    );
    #[cfg(windows)]
    assert!(
        matches!(
            &error,
            crate::message::LocalizedText::Message(message)
                if message.key == "backend.execution.stdin_deadline_exceeded"
        ),
        "expected blocked stdin deadline error, got: {error:?}"
    );
    assert!(start.elapsed() < Duration::from_secs(10), "{error}");
    let result = process.wait().unwrap();
    assert!(
        !result.success(),
        "Blocked input cannot report a successful command"
    );
    assert_pids_gone(&[pid, result.pid]);
}

#[cfg(windows)]
#[test]
fn job_evidence_write_failure_preserves_orphan_rejection_and_reaping() {
    let fixture = Fixture::new();
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner
        .spawn(fixture.spec("parent-first", Duration::from_secs(8)), None)
        .unwrap();
    let evidence = process.stdout_path().with_file_name("windows-job.jsonl");
    std::fs::create_dir(&evidence).unwrap();
    let result = process.wait().unwrap();
    assert_eq!(result.status, ProcessStatus::OrphanedMembers);
    assert_eq!(result.exit_code, Some(0));
    assert!(result.descendants_reclaimed);
    assert_descendants_gone(&fixture, 3);
}

#[test]
fn job_evidence_tail_keeps_separate_stream_budgets_and_the_full_path() {
    let fixture = Fixture::new();
    let stdout = fixture.0.join("stdout.log");
    let stderr = fixture.0.join("stderr.log");
    std::fs::write(&stdout, "original stdout marker").unwrap();
    std::fs::write(&stderr, "original stderr marker").unwrap();
    let evidence = fixture.0.join("windows-job.jsonl");
    std::fs::write(
        &evidence,
        format!("{}\nfinal evidence marker", "x".repeat(16 * 1024)),
    )
    .unwrap();
    let result = super::ProcessResult {
        scope: "budget-test".into(),
        pid: 1,
        pgid: None,
        status: ProcessStatus::OrphanedMembers,
        exit_code: Some(0),
        descendants_reclaimed: true,
        stdout,
        stderr: stderr.clone(),
    };
    let tail = result.output_tail();
    assert!(tail.contains("original stdout marker"));
    assert!(tail.contains("original stderr marker"));
    assert!(tail.contains("final evidence marker"));
    assert!(tail.ends_with(&evidence.display().to_string()));
    assert!(tail.len() < 5 * 1024);
    assert_eq!(
        std::fs::read_to_string(stderr).unwrap(),
        "original stderr marker"
    );
}
