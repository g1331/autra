use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::{ffi::OsString, fmt::Write, fs, path::Path, time::Duration};

const REQUEST: u32 = 1792;
const RESPONSE: &str = "id=1800";

fn run(
    scratch: &Path,
    binary: &Path,
    store: &Path,
    name: &str,
    power_loss: bool,
    write_failure: bool,
    batches: &[(u16, u32, &str)],
) -> Vec<String> {
    let mut input = String::from("PROTOCOL HostBatchV2\n");
    let mut expected_commits = 0;
    for (at, id, data) in batches {
        writeln!(input, "BEGIN {at}").unwrap();
        if !data.is_empty() {
            writeln!(
                input,
                "RX 0 STANDARD 0 {id} {} {}",
                data.len() / 2,
                data.to_ascii_lowercase()
            )
            .unwrap();
        }
        input.push_str("COMMIT\n");
        expected_commits += 1;
    }
    let logs = scratch.join(name);
    fs::create_dir(&logs).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut env = Vec::new();
    if power_loss {
        env.push(("AUTRA_TEST_NV_STORE_POWER_LOSS".into(), "1".into()));
    }
    if write_failure {
        env.push(("AUTRA_TEST_NV_STORE_WRITE_FAILURE".into(), "1".into()));
    }
    let mut spec = ProcessSpec::for_duration(
        vec![
            binary.as_os_str().to_owned(),
            OsString::from("--nv-store"),
            store.as_os_str().to_owned(),
        ],
        store.to_owned(),
        env.into_iter().collect(),
        Duration::from_secs(30),
        logs,
    )
    .unwrap();
    spec.stdin_stream = true;
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner.spawn(spec, None).unwrap();
    process.write_stdin(input.as_bytes()).unwrap();
    process.close_stdin();
    let result = process.wait().unwrap();
    assert_eq!(result.status, ProcessStatus::Exited, "{result:?}");
    assert_eq!(
        result.exit_code,
        Some(if power_loss { 7 } else { 0 }),
        "{name}: {}",
        result.output_tail()
    );
    let output = fs::read_to_string(result.stdout).unwrap();
    assert!(
        output.starts_with("READY HostBatchV2\nPROTOCOL_OK HostBatchV2\n"),
        "{output}"
    );
    let receipts: Vec<_> = output
        .lines()
        .filter(|line| line.starts_with("COMMIT_OK ") || line.starts_with("REJECT "))
        .collect();
    assert_eq!(receipts.len(), expected_commits, "{name}: {receipts:?}");
    assert!(
        receipts.iter().all(|line| line.starts_with("COMMIT_OK ")),
        "{name}: {receipts:?}"
    );
    output
        .lines()
        .filter(|line| {
            line.starts_with("OUT ") && line.split_whitespace().any(|field| field == RESPONSE)
        })
        .map(|line| {
            line.split_whitespace()
                .find_map(|field| field.strip_prefix("data="))
                .unwrap()
                .to_ascii_uppercase()
        })
        .collect()
}

fn build_host_batch(
    root: &Path,
    plan: &autosar_config_core::integration::ValidatedIntegrationPlan,
) -> std::path::PathBuf {
    build_with_application(root, plan, crate::support::uds::application())
}

fn build_with_application(
    root: &Path,
    plan: &autosar_config_core::integration::ValidatedIntegrationPlan,
    application: autosar_config_core::ApplicationSource,
) -> std::path::PathBuf {
    let project = root.join("project");
    autosar_config_core::prepare_ecu_project_with_applications(
        plan,
        tooling::native_target(),
        &[application],
    )
    .unwrap()
    .generate(&project)
    .unwrap();
    let build_dir = root.join("build");
    let output = tooling::run_public_command(
        tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None)
            .arg("-DFLS_HOST_STORE_TESTS=1"),
        root,
        "uds-build",
        Duration::from_secs(240),
    );
    assert!(output.status.success(), "{output:?}");
    tooling::native_binary(&build_dir, "ecu_host_batch")
}

// Verifies: SWS_Dem_00216, 00572, 01057
#[test]
fn test_sws_dem_00061_uds_services_execute_over_generated_can_tp_and_survive_restart() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::uds::sources()).unwrap();
    let binary = build_host_batch(&scratch.0, &plan);
    // Exercise checkpoint creation near a 190-byte path while leaving room for Win32 temp names.
    let parent = scratch.0.join("host-persistence/diagnostics");
    let padding = 190_usize.saturating_sub(parent.as_os_str().len() + "/store".len());
    let store = parent.join(format!("store{}", "x".repeat(padding)));
    fs::create_dir_all(&store).unwrap();
    let execute = |name, power, fail, batches: &[(u16, u32, &str)]| {
        run(&scratch.0, &binary, &store, name, power, fail, batches)
    };

    let requests = [
        ("072E123411223344", "037F2E3100000000"),
        ("0210030000000000", "065003003201F400"),
        ("072E123411223344", "037F2E3300000000"),
        ("0131000000000000", "037F311300000000"),
        ("0231040000000000", "037F311300000000"),
        ("042E123411000000", "037F2E3300000000"),
        ("0219010000000000", "037F191300000000"),
        ("0319030800000000", "037F191200000000"),
        ("0314FFFF00000000", "037F141300000000"),
        ("0385020100000000", "037F851300000000"),
        ("0285030000000000", "037F851200000000"),
        ("0227030000000000", "037F271200000000"),
        ("032701FF00000000", "037F271300000000"),
        ("062702ABCDEF0100", "037F272400000000"),
        ("0227010000000000", "0667011020304000"),
        ("0627020000000000", "037F273500000000"),
        ("0227010000000000", "0667011020304000"),
        ("0627020000000000", "037F273600000000"),
        ("0227010000000000", "037F273700000000"),
        ("062702ABCDEF0100", "037F273700000000"),
    ];
    let mut batches = requests
        .iter()
        .enumerate()
        .map(|(i, (request, _))| (1 + i as u16 * 5, REQUEST, *request))
        .collect::<Vec<_>>();
    let resume = [
        ("0227010000000000", "0667011020304000"),
        ("062702ABCDEF0100", "0267020000000000"),
        ("0227010000000000", "0667010000000000"),
        ("042E123411000000", "037F2E1300000000"),
        ("072E123411223344", "036E123400000000"),
        ("0322123400000000", "0762123411223344"),
        ("052E1235BEAF0000", "036E123500000000"),
        ("0322123500000000", "05621235BEAF0000"),
        ("0431020201000000", "037F312400000000"),
        ("0431030201000000", "037F312400000000"),
        ("0431040201000000", "037F311200000000"),
        ("0431010201000000", "037F311300000000"),
        ("0631010201CAFE00", "0471010201000000"),
        ("0431020201000000", "0471020201000000"),
        ("0431030201000000", "0671030201CAFE00"),
        ("0210010000000000", "065001003201F400"),
        ("0210030000000000", "065003003201F400"),
        ("072E123455667788", "037F2E3300000000"),
        ("0227010000000000", "0667011020304000"),
        ("062702ABCDEF0100", "0267020000000000"),
        ("0285020000000000", "02C5020000000000"),
    ];
    batches.extend(
        resume
            .iter()
            .enumerate()
            .map(|(i, (request, _))| (290 + i as u16 * 5, REQUEST, *request)),
    );
    batches.extend([
        (397, 800, "01000000"), // Reporting while DTC setting is off is suppressed.
        (410, REQUEST, "0319010800000000"),
    ]);
    // Bound the work per host batch while advancing the full 5000 ms S3 timeout.
    batches.extend((510..5430).step_by(100).map(|epoch| (epoch, 0, "")));
    batches.extend([
        (5430, REQUEST, "0227010000000000"), // S3 returned to default.
        (5440, REQUEST, "0285020000000000"),
        (5450, 800, "02000000"),
        (5480, REQUEST, "0319010800000000"),
        (5490, REQUEST, "0210030000000000"),
        (5500, REQUEST, "072E123455667788"),
        (5510, REQUEST, "0285020000000000"),
        (5520, REQUEST, "0285010000000000"),
    ]);
    let mut expected = requests
        .iter()
        .chain(resume.iter())
        .map(|(_, response)| *response)
        .collect::<Vec<_>>();
    expected.extend([
        "0659017F01000000",
        "037F277F00000000",
        "037F857F00000000",
        "0659017F01000200",
        "065003003201F400",
        "037F2E3300000000",
        "02C5020000000000",
        "02C5010000000000",
    ]);
    assert_eq!(
        execute("security-write-routine-report", false, false, &batches),
        expected
    );

    assert_eq!(
        execute(
            "restore-and-clear-single",
            true,
            false,
            &[
                (1, REQUEST, "0319010800000000"),
                (11, REQUEST, "0319020800000000"),
                (12, REQUEST, "3000000000000000"),
                (21, REQUEST, "0414FFFFFE000000"),
                (31, REQUEST, "0414123456000000"),
                (51, 0, ""),
                (61, REQUEST, "0319020800000000"),
            ]
        ),
        [
            "0659017F01000200",
            "100B59027F123456",
            "216C6543216C0000",
            "037F143100000000",
            "037F147800000000",
            "0154000000000000",
            "0759027F6543216C",
        ],
    );
    assert_eq!(
        execute(
            "restore-and-fail-clear",
            true,
            true,
            &[
                (1, REQUEST, "0319010800000000"),
                (11, REQUEST, "0414FFFFFF000000"),
                (51, 0, ""),
            ]
        ),
        ["0659017F01000100", "037F147800000000", "037F147200000000"],
    );
    assert_eq!(
        execute(
            "restore-and-clear-all",
            true,
            false,
            &[
                (1, REQUEST, "0319010800000000"),
                (11, REQUEST, "0414FFFFFF000000"),
                (51, 0, ""),
            ]
        ),
        ["0659017F01000100", "037F147800000000", "0154000000000000"],
    );
    assert_eq!(
        execute(
            "restart-after-clear",
            false,
            false,
            &[(1, REQUEST, "0319020800000000")]
        ),
        ["0359027F00000000"],
    );
}

#[test]
fn dtc_records_and_multi_did_reads_respect_the_configured_response_capacity() {
    let scratch = Scratch::new();
    let mut sources = crate::support::uds::sources();
    crate::support::mainline::diagnostic_buffer_capacity(&mut sources, 8);
    let plan = build(&sources).unwrap();
    let binary = build_host_batch(&scratch.0, &plan);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    assert_eq!(
        run(
            &scratch.0,
            &binary,
            &store,
            "overflow",
            false,
            false,
            &[
                (1, 800, "01000000"),
                (31, REQUEST, "0319010800000000"),
                (41, REQUEST, "0319020800000000"),
                (51, REQUEST, "0522123412350000"),
                (61, REQUEST, "0322123500000000"),
            ]
        ),
        [
            "0659017F01000200",
            "037F191400000000",
            "037F221400000000",
            "0562123500000000"
        ],
    );
}

// Verifies: SWS_Rte_08062, 02702, 08592
fn deadline_trace(first: &str, never: bool) -> Vec<String> {
    let scratch = Scratch::new();
    let mut sources = crate::support::uds::deadline_sources(first);
    if !never {
        crate::support::mainline::change(
            &mut sources,
            "ingress.arxml",
            "<HANDLE-NEVER-RECEIVED>true",
            "<HANDLE-NEVER-RECEIVED>false",
        );
    }
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    // Read the RTE status, delivered value and Dem status via DID 0x1234.
    // Remove the UDS fixture's independent fault injector.
    let mut app = crate::support::uds::application();
    let mut code = fs::read_to_string(&app.path).unwrap();
    let start = code.find("    static uint32 reported;").unwrap();
    let end = code
        .find("Ingress_SEC_CODE Std_ReturnType\nIngress_ReadData")
        .unwrap();
    code.replace_range(
        start..end,
        r#"    uint32 command = 0u;
    value[0] = Rte_Read_RxValue_Value(&command);
    value[1] = (uint8)command;
    value[3] = Dem_GetEventUdsStatus(2u, &value[2]);
}

"#,
    );
    app.path = scratch.0.join("deadline.c");
    fs::write(&app.path, code).unwrap();
    let binary = build_with_application(&scratch.0, &plan, app);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let mut batches: Vec<_> = (100..=1200)
        .step_by(100)
        .map(|epoch| (epoch, 0, ""))
        .collect();
    let read = "0322123400000000";
    let failed = "0319020100000000";
    batches.extend([
        (1201, REQUEST, read),
        (1211, REQUEST, failed),
        (1220, 800, "2A000000"),
        (1241, REQUEST, read),
        (1251, REQUEST, failed),
        (1350, 0, ""),
        (1451, REQUEST, failed),
        (1491, REQUEST, read),
        (1501, REQUEST, failed),
        (1510, 800, "2B000000"),
        (1531, REQUEST, read),
        (1541, REQUEST, failed),
        (1640, 0, ""),
        (1740, 0, ""),
        (1771, REQUEST, failed),
    ]);
    run(
        &scratch.0, &binary, &store, "deadline", false, false, &batches,
    )
}

#[test]
fn rx_deadline_waits_for_first_frame_then_reports_and_recovers() {
    assert_eq!(
        deadline_trace("0", true),
        [
            "0762123485005000",
            "0359027F00000000",
            "07621234002A0000",
            "0359027F00000000",
            "0359027F00000000",
            "07621234402A2F00",
            "0759027F6543212F",
            "07621234002B2E00",
            "0359027F00000000",
            "0759027F6543212F",
        ]
    );
}

#[test]
fn rx_deadline_reports_first_frame_loss_before_any_reception() {
    for (never, initial) in [(true, "07621234C5002F00"), (false, "0762123440002F00")] {
        assert_eq!(
            deadline_trace("1", never),
            [
                initial,
                "0759027F6543212F",
                "07621234002A2E00",
                "0359027F00000000",
                "0359027F00000000",
                "07621234402A2F00",
                "0759027F6543212F",
                "07621234002B2E00",
                "0359027F00000000",
                "0759027F6543212F",
            ]
        );
    }
}

#[test]
fn snapshot_records_survive_power_loss_and_age_out() {
    let scratch = Scratch::new();
    let sources = crate::support::uds::snapshot_records(crate::support::uds::sources(), "2");
    let plan = build(&sources).unwrap();
    let binary = build_host_batch(&scratch.0, &plan);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let execute = |name, batches: &[(u16, u32, &str)]| {
        run(&scratch.0, &binary, &store, name, true, false, batches)
    };
    let read = "0619041234560300";
    let flow = "3000000000000000";
    assert_eq!(
        execute(
            "capture",
            &[
                (1, REQUEST, "0210030000000000"),
                (11, REQUEST, "0227010000000000"),
                (21, REQUEST, "062702ABCDEF0100"),
                (31, REQUEST, "072E123411223344"),
                (41, 800, "01000000"),
                (81, REQUEST, read),
                (82, REQUEST, flow),
                (100, 0, "")
            ]
        ),
        [
            "065003003201F400",
            "0667011020304000",
            "0267020000000000",
            "036E123400000000",
            "100E59041234562F",
            "2103011234112233",
            "2244000000000000"
        ]
    );
    assert_eq!(
        execute(
            "restore",
            &[
                (1, REQUEST, "061904123456FF00"),
                (2, REQUEST, flow),
                (21, 800, "0A000000"),
                (65, 0, "")
            ]
        ),
        ["100E59041234566C", "2103011234112233", "2244000000000000"]
    );
    assert_eq!(
        execute(
            "age",
            &[
                (1, 800, "0B000000"),
                (41, REQUEST, "0319020800000000"),
                (51, REQUEST, read),
                (90, 0, "")
            ]
        ),
        ["0359027F00000000", "0659041234566000"]
    );
    assert_eq!(
        execute(
            "aged",
            &[(1, REQUEST, read), (11, REQUEST, "0319020800000000")]
        ),
        ["0659041234566000", "0359027F00000000"]
    );
}

#[test]
fn snapshot_records_age_after_one_complete_passing_cycle_at_threshold_one() {
    let scratch = Scratch::new();
    let sources = crate::support::uds::snapshot_records(crate::support::uds::sources(), "1");
    let plan = build(&sources).unwrap();
    let binary = build_host_batch(&scratch.0, &plan);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    assert_eq!(
        run(
            &scratch.0,
            &binary,
            &store,
            "first-cycle",
            true,
            false,
            &[
                (1, 800, "01000000"),
                (41, REQUEST, "0319020800000000"),
                (42, REQUEST, "3000000000000000"),
                (70, 0, ""),
            ]
        ),
        ["100B59027F123456", "212F6543212F0000"]
    );
    assert_eq!(
        run(
            &scratch.0,
            &binary,
            &store,
            "passing-cycle",
            true,
            false,
            &[
                (1, 800, "0A000000"),
                (41, REQUEST, "0619041234560300"),
                (51, REQUEST, "0319020800000000"),
            ]
        ),
        ["0659041234566000", "0359027F00000000"]
    );
}

#[test]
fn communication_control_bus_and_programming_restart() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::uds::control_sources()).unwrap();
    let mut app = crate::support::uds::application();
    let original = fs::read_to_string(&app.path).unwrap();
    app.path = scratch.0.join("Control.c");
    fs::write(
        &app.path,
        original.replace(
            "(void)Rte_Read_RxValue_Value(&command);",
            "(void)Rte_Read_RxValue_Value(&command);\n    (void)Rte_Write_TxValue_Value(command);",
        ),
    )
    .unwrap();
    let binary = build_with_application(&scratch.0, &plan, app);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let execute = |name: &str, batches: &[(u64, &str)]| {
        let (trace, log) = super::nm::run(
            &binary,
            &scratch.0.join(name),
            "HostBatchV3",
            batches,
            Some(&store),
        );
        assert!(
            !trace.contains("REJECT") && !trace.contains("COMMIT_ERROR"),
            "{trace} {log}"
        );
        trace
    };
    let trace = execute(
        "communication",
        &[
            (1, "COMM 0 FULL\n"),
            (16, "RX 0 STANDARD 0 1792 8 0210030000000000\n"),
            (21, "RX 0 STANDARD 0 1792 8 0328010100000000\n"),
            (26, "RX 0 STANDARD 0 1792 8 0328020100000000\n"),
            (35, "RX 0 STANDARD 0 1792 8 0328032300000000\n"),
            (
                50,
                "RX 0 STANDARD 0 800 4 01000000\nRX 0 STANDARD 0 1296 4 0901ffff\n",
            ),
            (70, "RX 0 STANDARD 0 1792 8 032800f300000000\n"),
            (
                82,
                "RX 0 STANDARD 0 800 4 02000000\nRX 0 STANDARD 0 1296 4 0901ffff\n",
            ),
            (100, ""),
        ],
    );
    let sent = |id: u32, from: u64, to: u64| {
        trace.lines().any(|line| {
            line.starts_with("OUT ")
                && line
                    .split_whitespace()
                    .any(|field| field == format!("id={id}"))
                && line
                    .split_whitespace()
                    .nth(1)
                    .and_then(|t| t.strip_prefix("epoch="))
                    .and_then(|n| n.parse::<u64>().ok())
                    .is_some_and(|n| (from..=to).contains(&n))
        })
    };
    for id in [801, 1297] {
        assert!(
            sent(id, 5, 34) && !sent(id, 42, 69) && sent(id, 78, 100),
            "{id} {trace}"
        );
    }
    assert!(
        trace.contains("data=026803")
            && trace.contains("data=026800")
            && trace.contains("data=037f2833")
            && trace.contains("data=037f287e"),
        "{trace}"
    );
    assert_eq!(super::nm::state(&trace, 50, 0, "cannm"), 4, "{trace}");
    assert_eq!(super::nm::state(&trace, 82, 0, "cannm"), 5, "{trace}");
    let app_data = |value: &str| {
        trace.lines().any(|line| {
            line.starts_with("OUT ") && line.contains(" id=801 ") && line.ends_with(value)
        })
    };
    assert!(
        !app_data("data=01000000") && app_data("data=02000000"),
        "{trace}"
    );
    let record = store.join("dcm_prog.bin");
    for (sid, sub, req, reply) in [
        (
            16,
            2,
            "RX 0 STANDARD 0 1792 8 0210020000000000\n",
            "065002003201f4",
        ),
        (17, 1, "RX 0 STANDARD 0 1792 8 0211010000000000\n", "025101"),
        (17, 3, "RX 0 STANDARD 0 1792 8 0211030000000000\n", "025103"),
    ] {
        let before = execute(
            &format!("before{sid}{sub}"),
            &[(1, "COMM 0 FULL\n"), (15, req), (32, "")],
        );
        assert_eq!(
            before.to_ascii_lowercase().contains(reply),
            sub == 3,
            "{before}"
        );
        let data = fs::read(&record).unwrap();
        assert_eq!(
            &data[..10],
            &[
                1,
                0,
                0,
                0,
                241,
                sid,
                sub,
                u8::from(sid == 16),
                0,
                u8::from(sub != 3)
            ]
        );
        let after = execute(&format!("after{sid}{sub}"), &[(1, ""), (40, "")]);
        assert_eq!(
            after.to_ascii_lowercase().contains(reply),
            sub != 3,
            "{after}"
        );
        assert!(!record.exists());
    }
}

#[test]
fn lin_advance_expires_security_cooldown_and_s3() {
    use crate::support::lin_stack::{SAMPLE_LIN22_LDF, with_lin_stack};
    use autosar_config_core::integration::testbench::{
        TestbenchCatalog, TestbenchFreshness, VirtualEcuLinClearSlaveResponseRequest,
        VirtualEcuSession, VirtualEcuUdsRequest,
    };
    let scratch = Scratch::new();
    let plan = build(&with_lin_stack(
        crate::support::uds::sources(),
        SAMPLE_LIN22_LDF,
    ))
    .unwrap();
    let binary = build_host_batch(&scratch.0, &plan);
    let catalog = TestbenchCatalog::from_plan(plan.description());
    let ch = catalog.lin_channels[0].clone();
    let mut session = VirtualEcuSession::start(
        binary,
        scratch.0.join("project"),
        scratch.0.join("build"),
        "lin-uds".into(),
        catalog,
        None,
    )
    .unwrap();
    let mut send = |request: &str| {
        session
            .send_uds(
                &VirtualEcuUdsRequest {
                    request_hex: request.into(),
                    label: None,
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .unwrap()
    };
    assert_eq!(send("10 03").snapshot.active_session, 3);
    for nrc in [0x35, 0x36] {
        assert_eq!(send("27 01").uds_response.unwrap().response_sid, Some(0x67));
        assert_eq!(
            send("27 02 00 00 00 00").uds_response.unwrap().nrc_code,
            Some(nrc)
        );
    }
    let before = session.current_epoch_ms();
    let locked = session.snapshot(TestbenchFreshness::Fresh, None);
    assert_eq!(locked.security_delay_remaining_ms, 200);
    assert_eq!(locked.s3_remaining_ms, Some(5000));
    let mut advance = |ms| {
        session
            .lin_clear_slave_response(
                &VirtualEcuLinClearSlaveResponseRequest {
                    channel_key: ch.channel_key.clone(),
                    lin_channel_id: ch.lin_channel_id,
                    frame_id: 0x11,
                    advance_ms: Some(ms),
                },
                TestbenchFreshness::Fresh,
                None,
            )
            .unwrap()
    };
    let first = advance(100);
    assert_eq!(first.snapshot.security_delay_remaining_ms, 100);
    assert_eq!(first.snapshot.s3_remaining_ms, Some(4900));
    let last = advance(4900);
    assert_eq!(session.current_epoch_ms(), before + 5000);
    assert_eq!(last.snapshot.active_session, 1);
    assert_eq!(last.snapshot.security_delay_remaining_ms, 0);
    assert_eq!(last.snapshot.security_attempt_count, 0);
    assert_eq!(
        last.new_traces
            .iter()
            .filter(|t| t.payload_hex.contains("S3 TIMEOUT"))
            .count(),
        1
    );
    session.stop().unwrap();
}
