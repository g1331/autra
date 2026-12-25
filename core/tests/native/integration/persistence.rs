use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::ffi::OsString;
use std::{fs, path::Path, time::Duration};

const PAGE: usize = 32;

fn word(image: &[u8], address: usize) -> u32 {
    u32::from_le_bytes(image[address..address + 4].try_into().unwrap())
}

fn active_bank(image: &[u8]) -> usize {
    let second = image.len() / 2;
    let active = |base| {
        word(image, base) == u32::from_le_bytes(*b"FEE1")
            && image[base + PAGE..base + 2 * PAGE]
                .iter()
                .all(|&byte| byte == 0)
    };
    match (active(0), active(second)) {
        (true, false) => 0,
        (false, true) => second,
        (true, true) if word(image, second + 8) == word(image, 8).wrapping_add(1) => second,
        (true, true) => 0,
        (false, false) => panic!("no activated Fee bank"),
    }
}

/// Locate the latest committed payload in the raw flash checkpoint.
pub(super) fn fee_payload(image: &[u8], block: u16) -> usize {
    let base = active_bank(image);
    let end = base + image.len() / 2;
    let mut cursor = base + 2 * PAGE;
    let mut address = None;
    while cursor + 2 * PAGE <= end && word(image, cursor) == u32::from_le_bytes(*b"REC1") {
        let length = word(image, cursor + 8) as usize;
        let data = cursor + PAGE;
        let trailer = data + length.div_ceil(PAGE) * PAGE;
        if word(image, cursor + 4) == u32::from(block)
            && image[trailer..trailer + PAGE].iter().all(|&byte| byte == 0)
        {
            address = (length != 0).then_some(data);
        }
        cursor = trailer + PAGE;
    }
    address.expect("configured block should have a committed payload")
}

fn assert_persistence_rejections(project: &Path, build_dir: &Path, scratch: &Path) {
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/bsw-contracts/persistence_errors.c");
    let build = tooling::run_public_command(
        tooling::ecu_behavior_build_command(project, build_dir, "probe", Some(&source))
            .arg("-DFLS_HOST_STORE_TESTS=1"),
        scratch,
        "build-persistence-errors",
        Duration::from_secs(120),
    );
    assert!(build.status.success(), "{build:?}");
    let binary = tooling::native_binary(build_dir, "ecu_probe");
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
            scratch,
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
        tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None)
            .arg("-DFLS_HOST_STORE_TESTS=1"),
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
    let first_image = fs::read(&image).unwrap();
    for block in [2, 3] {
        let offset = fee_payload(&first_image, block);
        assert_eq!(&first_image[offset..offset + 2], b"AB");
    }
    run("restart", true, &[], "startup=0 read=0 value=4142", true);
    let saved = fs::read(&image).unwrap();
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

    // Verifies: SWS_NvM_00199, 00279
    let mut damaged = saved.clone();
    damaged[fee_payload(&saved, 2)] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run("backup", true, &[], "startup=0 read=0 value=4142", true);
    let repaired = fs::read(&image).unwrap();
    for block in [2, 3] {
        let offset = fee_payload(&repaired, block);
        assert_eq!(&repaired[offset..offset + 2], b"AB");
    }

    damaged[fee_payload(&saved, 3)] ^= 0x80;
    fs::write(&image, &damaged).unwrap();
    run(
        "both-corrupt",
        true,
        &[],
        "startup=8 read=8 value=1122",
        true,
    );

    // Well-formed but incompatible layout, and an unrecognized bank magic.
    let base = active_bank(&saved);
    let mut mismatched = saved.clone();
    mismatched[base + 4] ^= 1;
    mismatched[base + 12] ^= 1;
    let mut wrong_version = saved.clone();
    wrong_version[base] ^= 1;
    for (name, case) in [
        ("truncated", &saved[..20]),
        ("layout", mismatched.as_slice()),
        ("version", wrong_version.as_slice()),
    ] {
        fs::write(&image, case).unwrap();
        let errors = run(name, true, &[], "startup=8 read=8 value=1122", true);
        if name == "truncated" {
            assert!(errors.contains("invalid image size"), "{errors}");
        }
    }
    assert_persistence_rejections(&project, &build_dir, &scratch.0);
}

#[test]
fn arxml_configured_nvm_fee_memacc_fls_chain_round_trips_and_notifies() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::persistence::full_storage_lower_sources()).unwrap();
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

    // Confirm real ARXML-derived MemAcc/Fee/NvM configuration artifacts are emitted
    // (non-default area ID 7, notification-driven FeePollingMode = STD_OFF, MemAcc callback).
    let fee_cfg = fs::read_to_string(project.join("generated/include/Fee_Cfg.h")).unwrap();
    assert!(fee_cfg.contains("FEE_POLLING_MODE") && fee_cfg.contains("STD_OFF"));
    assert!(fee_cfg.contains("FEE_ADDRESS_AREA_ID") && fee_cfg.contains("7u"));
    let memacc_pbcfg = fs::read_to_string(project.join("generated/src/MemAcc_PBcfg.c")).unwrap();
    assert!(memacc_pbcfg.contains("Fee_MemAccJobEndNotification"));
    assert!(memacc_pbcfg.contains("7u,"));
    let nvm_pbcfg = fs::read_to_string(project.join("generated/src/NvM_PBcfg.c")).unwrap();
    assert!(nvm_pbcfg.contains("MemAcc_Init(&MemAcc_Config)"));

    let build_dir = scratch.0.join("build");
    let output = tooling::run_public_command(
        tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None)
            .arg("-DFLS_HOST_STORE_TESTS=1"),
        &scratch.0,
        "full-storage-lower-build",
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

    let run = |name: &str, env: &[(&str, &str)], expected: &str| {
        let logs = scratch.0.join(name);
        fs::create_dir(&logs).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let mut spec = ProcessSpec::for_duration(
            vec![
                binary.as_os_str().to_owned(),
                OsString::from("--nv-store"),
                store.as_os_str().to_owned(),
            ],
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
        assert_eq!(result.exit_code, Some(0), "{}", result.output_tail());
        let errors = fs::read_to_string(result.stderr).unwrap();
        let text = fs::read_to_string(result.stdout).unwrap();
        assert!(
            text.contains("PROTOCOL_OK HostBatchV2") && text.contains("COMMIT_OK"),
            "{text}{errors}"
        );
        assert!(errors.contains(expected), "{text}{errors}");
        errors
    };

    let save_err = run(
        "arxml-save",
        &[("AUTRA_TEST_NVM_VALUE", "XY")],
        "startup=8 read=8 value=1122",
    );
    assert!(save_err.contains("nv-test final=0"), "{save_err}");
    let saved = fs::read(&image).unwrap();
    for block in [2, 3] {
        let offset = fee_payload(&saved, block);
        assert_eq!(&saved[offset..offset + 2], b"XY");
    }

    let restart_err = run("arxml-restart", &[], "startup=0 read=0 value=5859");
    assert!(restart_err.contains("nv-test final=0"), "{restart_err}");
}
