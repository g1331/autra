use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::{ffi::OsString, fs, path::Path, time::Duration};

// Verifies: SWS_Dem_00029, 01189, 01325
// Verifies: SWS_Fim_00090, 00094
// Verifies: SWS_Fim_00006, 00011, 00018, 00020, 00021, 00025, 00064, 00069, 00077, 00082, 00102
// Verifies: SWS_Dem_00579, 00219, 00412, 00787, 00599
// Verifies: ECUC_Dem_00601, 00628, 00629, 00632, 00936, 00937
// Verifies: SWS_Dem_00003, 00010, 00016, 00060, 00079, 00080, 00125, 00183, 00194, 00201
// Verifies: SWS_Dem_00208, 00213–00215, 00230, 00242, 00243, 00256, 00339, 00578, 00626
// Verifies: SWS_Dem_00329, 00657, 00671, 01282, 01408, 91006, 91008, 91010
// Verifies[Dem]: SWS_BSW_00042, 00045, 00049, 00050, 00201, 00203, 00212, 00243, 00255
// Verifies: SWS_Dem_01238, 00341, 00388, 01183
#[test]
fn test_sws_dem_01237_survives_restart_only_after_the_configured_storage_trigger() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::dem::with_fim(
        crate::support::dem::with_callbacks(),
    ))
    .unwrap();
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
    let cmake = fs::read_to_string(project.join("CMakeLists.txt")).unwrap();
    assert!(
        cmake
            .split("if(MSVC)")
            .next()
            .unwrap()
            .contains("add_compile_definitions(AUTRA_HOST_FIM=1)")
    );
    let build_dir = scratch.0.join("build");
    let output = tooling::run_public_command(
        tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None)
            .arg("-DFLS_HOST_STORE_TESTS=1"),
        &scratch.0,
        "dem-build",
        Duration::from_secs(240),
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
        if name.starts_with("failed-") {
            env.push(("AUTRA_TEST_NV_STORE_WRITE_FAILURE".into(), "1".into()));
        }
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
        // The first application activation at 10 ms precedes the scheduled
        // Dem/NvM step. Stop there to exercise a write still in flight.
        let end = if name.starts_with("in-flight") {
            10
        } else {
            50
        };
        process
            .write_stdin(format!("PROTOCOL HostBatchV2\nBEGIN {end}\nCOMMIT\n").as_bytes())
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
    run("fim", "fim", true, "fim-permission-ok");
    let failed = run("failed-report", "report", true, "dem-callbacks-ok");
    assert_eq!(
        failed.matches("injected image write failure").count(),
        1,
        "{failed}"
    );
    assert!(!image.exists());
    assert!(
        run("immediate-then-loss", "report", true, "dem-start=50,50").contains("dem-callbacks-ok")
    );
    let immediate = fs::read(&image).unwrap();
    run("immediate-restart", "", true, "dem-start=6c,50");
    assert_eq!(fs::read(&image).unwrap(), immediate);

    fs::remove_file(&image).unwrap();
    run("graceful", "report", false, "dem-start=50,50");
    run("graceful-restart", "", true, "dem-start=6c,6c");

    let before = fs::read(&image).unwrap();
    run("refail-power-loss", "refail", true, "dem-refail-ok");
    assert_eq!(fs::read(&image).unwrap(), before);
    run("refail", "refail", false, "dem-refail-ok");
    let refailed = fs::read(&image).unwrap();
    let payload = super::persistence::fee_payload(&refailed, 2);
    assert_eq!(refailed[payload + 4], 2);
    run("refail-restart", "restored-refail", true, "dem-start=6c,6c");
    fs::write(&image, &before).unwrap();
    let failed = run("failed-clear", "clear", true, "dem-clear-error");
    assert_eq!(
        failed.matches("injected image write failure").count(),
        1,
        "{failed}"
    );
    assert_eq!(fs::read(&image).unwrap(), before);
    let clear = run("clear-then-loss", "clear", true, "dem-start=6c,6c");
    assert!(clear.contains("dem-clear-ok"), "{clear}");
    run("clear-restart", "", true, "dem-start=50,6c");

    let mut damaged = fs::read(&image).unwrap();
    let offsets = [2, 3].map(|block| super::persistence::fee_payload(&damaged, block));
    damaged[offsets[0]] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run("first-copy-corrupt", "", true, "dem-start=50,6c");
    damaged[offsets[1]] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run("both-copies-corrupt", "", true, "dem-start=50,50");
    fs::remove_file(&image).unwrap();
    run("in-flight-write", "report", false, "dem-start=50,50");
    run("write-restart", "", true, "dem-start=6c,6c");
    let pending = run("in-flight-clear", "clear", false, "dem-start=6c,6c");
    assert!(!pending.contains("dem-clear-ok"));
    run("pending-restart", "", true, "dem-start=50,6c");

    let errors_probe = fixtures.join("dem_errors.c");
    let build = tooling::run_public_command(
        tooling::ecu_behavior_build_command(&project, &build_dir, "probe", Some(&errors_probe))
            .arg("-DFLS_HOST_STORE_TESTS=1"),
        &scratch.0,
        "dem-det-build",
        Duration::from_secs(240),
    );
    assert!(build.status.success(), "{build:?}");
    let stale = tooling::run_public_command(
        std::process::Command::new(tooling::native_binary(&build_dir, "ecu_probe")).arg("stale"),
        &scratch.0,
        "stale",
        Duration::from_secs(30),
    );
    assert!(stale.status.success(), "{stale:?}");
    for (mode, report) in [
        // Verifies: SWS_Dem_00648
        ("lock", "54/0/26/64"),
        ("selection", "54/0/184/64"),
        ("clear", "54/0/35/64"),
        ("monitor", "54/0/181/17"),
        ("uninit", "54/0/4/32"),
        ("internal", "54/0/4/16"),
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
