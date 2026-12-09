use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::ffi::OsString;
use std::{fs, path::Path, time::Duration};

#[test]
fn persistence_rejections_report_the_r24_11_error_identity() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::persistence::sources()).unwrap();
    let files = prepared_pipeline_files_for_target(&plan, tooling::native_target());
    for (name, contents) in files {
        let path = scratch.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(scratch.0.join("target.json")).unwrap()).unwrap();
    let binary = tooling::native_binary(&scratch.0, "persistence-errors");
    let mut cc = tooling::c_compiler();
    cc.current_dir(&scratch.0).arg("-Werror");
    for flag in target["compilerFlags"].as_array().unwrap() {
        cc.arg(flag.as_str().unwrap());
    }
    for include in target["includePaths"].as_array().unwrap() {
        cc.arg("-I").arg(include.as_str().unwrap());
    }
    if cfg!(target_os = "linux") {
        cc.arg("-pthread");
    }
    cc.args([
        "bsw/src/Crc.c",
        "bsw/src/Fee.c",
        "bsw/src/NvM.c",
        "bsw/src/Det.c",
        "integration/src/Det_Host.c",
        "integration/src/Fee_HostStorage.c",
        "integration/src/SchM_Persistence_Host.c",
        "integration/src/SchM_CanIf_Host.c",
        "integration/src/Can_HostLock.c",
    ])
    .arg(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/bsw-contracts/persistence_errors.c"),
    )
    .arg("-o")
    .arg(&binary);
    let build = tooling::run_public_command(
        &mut cc,
        &scratch.0,
        "compile-persistence-errors",
        Duration::from_secs(30),
    );
    assert!(build.status.success(), "{build:?}");
    for (mode, report, code) in [
        ("fee-uninit", "21/0/6/1", 134),
        ("nvm-uninit", "20/0/12/20", 134),
        ("fee-id", "21/0/7/2", 134),
        ("fee-offset", "21/0/2/3", 134),
        ("fee-length", "21/0/2/5", 134),
        ("fee-zero", "21/0/2/5", 134),
        ("fee-null", "21/0/3/4", 134),
        ("nvm-id", "20/0/4/10", 134),
        ("nvm-null", "20/0/4/14", 134),
        ("nvm-pending", "20/0/7/21", 134),
        ("fee-busy", "", 0),
    ] {
        let result = tooling::run_public_command(
            std::process::Command::new(&binary).arg(mode),
            &scratch.0,
            mode,
            Duration::from_secs(30),
        );
        assert_eq!(result.status.code(), Some(code), "{mode}: {result:?}");
        assert_eq!(
            String::from_utf8_lossy(&result.stdout).trim(),
            report,
            "{mode}"
        );
        assert!(result.stderr.is_empty(), "{mode}: {result:?}");
    }
}

#[test]
fn host_emulated_store_round_trips_and_recovers() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::persistence::sources()).unwrap();
    let project = scratch.0.join("project");
    let application = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/bsw-contracts/nvm_application.c");
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        tooling::native_target(),
        &[autosar_config_core::ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: application,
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
        "persistence-build",
        Duration::from_secs(120),
    );
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let binary = tooling::native_binary(&build_dir, "ecu_host_batch");
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let image = store.join("host_fee_image.bin");
    let run =
        |name: &str, persistent: bool, env: &[(&str, &str)], expected: &str, success: bool| {
            let logs = scratch.0.join(name);
            fs::create_dir(&logs).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
            }
            let mut argv = vec![binary.as_os_str().to_owned()];
            if persistent {
                argv.extend([OsString::from("--nv-store"), store.as_os_str().to_owned()]);
            }
            let mut spec = ProcessSpec::for_duration(
                argv,
                store.clone(),
                env.iter()
                    .map(|(key, value)| ((*key).into(), (*value).into()))
                    .collect(),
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
                Some(if success { 0 } else { 7 }),
                "{}",
                result.output_tail()
            );
            let errors = fs::read_to_string(result.stderr).unwrap();
            let text = fs::read_to_string(result.stdout).unwrap();
            assert!(
                text.contains("PROTOCOL_OK HostBatchV2") && text.contains("COMMIT_OK"),
                "{text}{errors}"
            );
            assert!(errors.contains(expected), "{text}{errors}");
            errors
        };

    let first = run(
        "volatile",
        false,
        &[("AUTRA_TEST_NVM_VALUE", "AB")],
        "startup=8 read=8 value=1122",
        true,
    );
    assert!(first.contains("nv-test final=0"), "{first}");
    assert_eq!(fs::read_dir(&store).unwrap().count(), 0);
    run(
        "save",
        true,
        &[("AUTRA_TEST_NVM_VALUE", "AB")],
        "startup=8 read=8 value=1122",
        true,
    );
    let saved = fs::read(&image).unwrap();
    assert_eq!(&saved[..12], b"AUTRAFEE\x01\x00\x00\x00");
    assert_eq!(&saved[17..19], b"AB");
    assert_eq!(&saved[21..23], b"AB");
    run("restart", true, &[], "startup=0 read=0 value=4142", true);
    let exits = [
        ("power-loss", "AUTRA_TEST_NV_STORE_POWER_LOSS"),
        ("write-failure", "AUTRA_TEST_NV_STORE_WRITE_FAILURE"),
    ];
    for (name, trigger) in exits {
        let errors = run(
            name,
            true,
            &[(trigger, "1"), ("AUTRA_TEST_NVM_VALUE", "CD")],
            "startup=0 read=0 value=4142",
            false,
        );
        assert!(errors.contains("nv-test final=0"), "{errors}");
        assert_eq!(fs::read(&image).unwrap(), saved, "{name}");
    }

    let mut damaged = saved.clone();
    damaged[17] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run("backup", true, &[], "startup=0 read=0 value=4142", true);
    assert_eq!(fs::read(&image).unwrap(), saved);

    damaged[21] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run(
        "both-corrupt",
        true,
        &[],
        "startup=8 read=8 value=1122",
        true,
    );
    let mut mismatched = saved.clone();
    mismatched[12] ^= 1;
    let mut wrong_version = saved.clone();
    wrong_version[8] += 1;
    for (name, case, message) in [
        ("truncated", &saved[..20], "invalid image size"),
        ("layout", mismatched.as_slice(), "layout hash mismatch"),
        (
            "version",
            wrong_version.as_slice(),
            "format version mismatch",
        ),
    ] {
        fs::write(&image, case).unwrap();
        let errors = run(name, true, &[], "startup=8 read=8 value=1122", true);
        assert!(errors.contains(message), "{errors}");
    }
}
