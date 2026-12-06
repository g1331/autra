//! Linux sealed ECU sanitizers and focused OS thread owners, without changing delivery builds.
use super::*;
use std::fs;
use std::path::Path;
use std::process::{Command, Output};
use std::time::Duration;

fn enabled() -> bool {
    cfg!(target_os = "linux")
        && matches!(
            std::env::var("AUTOSAR_SANITIZE").as_deref(),
            Ok("thread" | "address,undefined")
        )
}

fn require_success(output: &Output) {
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

fn instrument(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
    link_flags: &[&str],
) {
    require_success(&tooling::run_public_command(
        tooling::ecu_build_command(project, output, mode, control).args(link_flags),
        output.parent().unwrap(),
        &format!("build-{mode}"),
        Duration::from_secs(180),
    ));
    let commands: Vec<serde_json::Value> =
        serde_json::from_slice(&fs::read(output.join("compile_commands.json")).unwrap()).unwrap();
    assert!(
        !commands.is_empty(),
        "CMake must export compile_commands.json"
    );
    let sanitizer = format!("-fsanitize={}", std::env::var("AUTOSAR_SANITIZE").unwrap());
    for entry in &commands {
        let cmd = entry["command"].as_str().unwrap();
        assert!(cmd.contains(&sanitizer), "missing sanitizer flag: {cmd}");
        for define in ["-DECU_TARGET_TESTS", "-DOS_HOST_FAILURE_TESTS"] {
            assert_eq!(cmd.contains(define), mode == "test", "{cmd}");
        }
    }
}

#[test]
fn sealed_probe_and_test_modes_preserve_closure_and_runtime_protocol() {
    if !enabled() {
        return;
    }
    let scratch = Scratch::new();
    let (project, _) = single_component_project(&scratch.0, tooling::native_target());
    let before = packages::package_tree(&project);
    for mode in ["probe", "test"] {
        let output = scratch.0.join(mode);
        instrument(&project, &output, mode, None, &[]);
        let binary = tooling::native_binary(&output, "ecu_probe");
        let run = tooling::run_public_command(
            &mut Command::new(&binary),
            &scratch.0,
            &format!("run-{mode}"),
            Duration::from_secs(30),
        );
        require_success(&run);
        let stdout = String::from_utf8_lossy(&run.stdout);
        assert!(stdout.contains("ecu_probe completed=20"), "{stdout}");
        assert!(
            stdout.contains("lifecycle=Closed state=Ready reason=0"),
            "{stdout}"
        );
        assert_eq!(
            run.stderr,
            b"COM_TX_REJECT_END count=0\n",
            "{}",
            String::from_utf8_lossy(&run.stderr)
        );
        let rejected = tooling::run_public_command(
            Command::new(&binary).arg(if mode == "test" { "1" } else { "unexpected" }),
            &scratch.0,
            &format!("reject-{mode}"),
            Duration::from_secs(30),
        );
        assert!(!rejected.status.success(), "{rejected:?}");
        if mode == "probe" {
            assert_eq!(rejected.status.code(), Some(98));
        } else {
            let stdout = String::from_utf8_lossy(&rejected.stdout);
            assert!(stdout.contains("fail_stage=1"), "{stdout}");
            assert!(stdout.contains("ecu_shutdown reason="), "{stdout}");
        }
    }
    assert_eq!(packages::package_tree(&project), before);
}

#[test]
fn sealed_control_reports_runtime_faults_and_accepts_clean_boundaries() {
    if !enabled() || std::env::var("AUTOSAR_SANITIZE").as_deref() != Ok("address,undefined") {
        return;
    }
    let scratch = Scratch::new();
    let (project, _) = single_component_project(&scratch.0, tooling::native_target());
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sanitizers/sanitizer_faults.c");
    let output = scratch.0.join("faults");
    instrument(&project, &output, "probe", Some(&fixture), &[]);
    let binary = tooling::native_binary(&output, "ecu_probe");
    for (fault, bad, clean, report) in [
        (
            "overflow",
            "16",
            "8",
            "ERROR: AddressSanitizer: global-buffer-overflow",
        ),
        ("undefined", "40", "1", "runtime error: shift exponent 40"),
    ] {
        let run = tooling::run_public_command(
            Command::new(&binary).args([fault, bad]),
            &scratch.0,
            fault,
            Duration::from_secs(30),
        );
        assert!(!run.status.success(), "{run:?}");
        let stderr = String::from_utf8_lossy(&run.stderr);
        assert!(stderr.contains(report), "{fault}: {stderr}");
        let run = tooling::run_public_command(
            Command::new(&binary).args([fault, clean]),
            &scratch.0,
            &format!("clean-{fault}"),
            Duration::from_secs(30),
        );
        require_success(&run);
        assert!(run.stderr.is_empty(), "{run:?}");
    }
}

#[test]
fn shared_host_batch_separates_instrumentation_and_consumer_images() {
    if !enabled() {
        return;
    }
    let scratch = Scratch::new();
    let (project, _) = single_component_project(&scratch.0, tooling::native_target());
    let production =
        sealed_builds::host_batch_with_sanitizer(&project, &scratch.0.join("plain"), None);
    let first = sealed_builds::host_batch(&project, &scratch.0.join("first"));
    let bytes = fs::read(&first).unwrap();
    assert!(
        fs::read(production).unwrap() != bytes,
        "sanitizer reused production image"
    );
    fs::write(&first, b"mutated consumer").unwrap();
    let second = sealed_builds::host_batch(&project, &scratch.0.join("second"));
    assert!(
        fs::read(&second).unwrap() == bytes,
        "consumer modified cached image"
    );
    verify_production_owner_binary(&second, &scratch.0, None);
}

#[test]
fn sealed_os_registration_and_interrupt_identity_use_real_thread_owners() {
    if !enabled() {
        return;
    }
    let scratch = Scratch::new();
    let (project, _) = single_component_project(&scratch.0, tooling::native_target());
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/os/os_lifecycle_threads.c");
    let output = scratch.0.join("thread-owners");
    instrument(&project, &output, "probe", Some(&fixture), &[]);
    let run = tooling::run_public_command(
        &mut Command::new(tooling::native_binary(&output, "ecu_probe")),
        &scratch.0,
        "thread-owners",
        Duration::from_secs(30),
    );
    require_success(&run);
    assert_eq!(
        String::from_utf8_lossy(&run.stdout).trim(),
        "registration=published host_isr=inactive dispatcher_isr=restored"
    );
    assert!(run.stderr.is_empty(), "{run:?}");
}

#[test]
fn sealed_actor_signal_lifecycle_preserves_context_and_terminal_stop() {
    if !enabled() {
        return;
    }
    let scratch = Scratch::new();
    let (project, _) = single_component_project(&scratch.0, tooling::native_target());
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/os/os_signal_lifecycle.c");
    let output = scratch.0.join("signal-lifecycle");
    instrument(
        &project,
        &output,
        "probe",
        Some(&fixture),
        &["-Wl,--wrap=pthread_detach"],
    );
    let plain = scratch.0.join("signal-lifecycle-plain");
    require_success(&tooling::run_public_command(
        tooling::ecu_production_build_command(&project, &plain, "probe", Some(&fixture))
            .args(["-Wl,--wrap=pthread_detach"]),
        &scratch.0,
        "build-signal-lifecycle-plain",
        Duration::from_secs(180),
    ));
    for (name, directory) in [("production", plain), ("sanitized", output)] {
        let run = tooling::run_public_command(
            &mut Command::new(tooling::native_binary(&directory, "ecu_probe")),
            &scratch.0,
            &format!("signal-lifecycle-{name}"),
            Duration::from_secs(30),
        );
        require_success(&run);
        assert_eq!(
            String::from_utf8_lossy(&run.stdout).trim(),
            "suspend=acknowledged resume=progress context=preserved terminal=irreversible running=stopped closed=detached"
        );
        assert!(run.stderr.is_empty(), "{run:?}");
    }
}
