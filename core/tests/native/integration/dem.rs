use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::{ffi::OsString, fs, path::Path, time::Duration};

#[test]
fn dem_survives_restart_only_after_the_configured_storage_trigger() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::dem::sources()).unwrap();
    let project = scratch.0.join("project");
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/bsw-contracts");
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        tooling::native_target(),
        &[autosar_config_core::ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: fixtures.join("dem_application.c"),
        }],
    )
    .unwrap()
    .generate(&project)
    .unwrap();
    let build_dir = scratch.0.join("build");
    let output = tooling::run_public_command(
        tooling::ecu_production_build_command(&project, &build_dir, "host-batch", None)
            .env("CFLAGS", "-DFEE_HOST_STORAGE_TESTS=1"),
        &scratch.0,
        "dem-build",
        Duration::from_secs(120),
    );
    assert!(output.status.success(), "{output:?}");
    let binary = tooling::native_binary(&build_dir, "ecu_host_batch");
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let image = store.join("host_fee_image.bin");
    let run = |name: &str, operation: &str, power_loss: bool, expected: &str| {
        let logs = scratch.0.join(name);
        fs::create_dir(&logs).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let mut env = vec![("AUTRA_TEST_DEM_OPERATION".into(), operation.into())];
        if power_loss {
            env.push(("AUTRA_TEST_NV_STORE_POWER_LOSS".into(), "1".into()));
        }
        let mut spec = ProcessSpec::for_duration(
            vec![
                binary.as_os_str().to_owned(),
                OsString::from("--nv-store"),
                store.as_os_str().to_owned(),
            ],
            store.clone(),
            env.into_iter().collect(),
            Duration::from_secs(30),
            logs,
        )
        .unwrap();
        spec.stdin_stream = true;
        let owner = ProcessOwner::new().unwrap();
        let mut process = owner.spawn(spec, None).unwrap();
        process
            .write_stdin(b"PROTOCOL HostBatchV2\nBEGIN 50\nCOMMIT\n")
            .unwrap();
        process.close_stdin();
        let result = process.wait().unwrap();
        assert_eq!(result.status, ProcessStatus::Exited, "{result:?}");
        assert_eq!(
            result.exit_code,
            Some(if power_loss { 7 } else { 0 }),
            "{}",
            result.output_tail()
        );
        let errors = fs::read_to_string(result.stderr).unwrap();
        assert!(errors.contains(expected), "{name}: {errors}");
        errors
    };
    run("immediate-then-loss", "report", true, "dem-start=50,50");
    let immediate = fs::read(&image).unwrap();
    run("immediate-restart", "", true, "dem-start=6c,50");
    assert_eq!(fs::read(&image).unwrap(), immediate);

    fs::remove_file(&image).unwrap();
    run("graceful", "report", false, "dem-start=50,50");
    run("graceful-restart", "", true, "dem-start=6c,6c");

    let clear = run("clear-then-loss", "clear", true, "dem-start=6c,6c");
    assert!(clear.contains("dem-clear-ok"), "{clear}");
    run("clear-restart", "", true, "dem-start=50,6c");

    let mut damaged = fs::read(&image).unwrap();
    // 16-byte header followed by the two six-byte redundant slots, each
    // beginning with a validity marker. Alter a payload byte in each copy.
    damaged[17] ^= 0x80;
    damaged[23] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run("both-copies-corrupt", "", true, "dem-start=50,50");
    let errors_probe = fixtures.join("dem_errors.c");
    let build = tooling::run_public_command(
        &mut tooling::ecu_production_build_command(
            &project,
            &build_dir,
            "probe",
            Some(&errors_probe),
        ),
        &scratch.0,
        "dem-det-build",
        Duration::from_secs(120),
    );
    assert!(build.status.success(), "{build:?}");
    for (mode, report) in [
        ("uninit", "54/0/4/32"),
        ("event", "54/0/4/18"),
        ("status", "54/0/182/17"),
        ("cycle", "54/0/8/18"),
        ("condition", "54/0/57/18"),
        ("dtc", "54/0/183/18"),
    ] {
        let result = tooling::run_public_command(
            std::process::Command::new(tooling::native_binary(&build_dir, "ecu_probe")).arg(mode),
            &scratch.0,
            mode,
            Duration::from_secs(30),
        );
        assert_eq!(result.status.code(), Some(134), "{mode}: {result:?}");
        assert_eq!(
            String::from_utf8_lossy(&result.stdout).trim(),
            report,
            "{mode}"
        );
    }
}
