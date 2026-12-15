//! A generated ECU exercising functional diagnostics, transport blocks and raw CAN.
use super::*;
use autosar_config_core::execution::{ProcessOwner, ProcessSpec, ProcessStatus};
use std::{fs, time::Duration};

// Verifies: SWS_Dcm_00001
// Verifies: SWS_PduR_00504
// Verifies: SWS_CANIF_00645, 00646, 00852
#[test]
fn production_can_features_run_through_generated_ecu() {
    let scratch = Scratch::new();
    let project = scratch.0.join("project");
    crate::support::production_can::generate(&project, &scratch.0, tooling::native_target());
    // The response to each functional TesterPresent uses the physical response ID.
    // The physical FF opens a two-block receive. The multi-DID response also
    // spans two blocks, with a WAIT between the two tester CTS frames.
    let input = concat!(
        "PROTOCOL HostBatchV2\n",
        "BEGIN 10\nRX 0 STANDARD 0 2015 8 023e000000000000\nCOMMIT\n",
        "BEGIN 20\nRX 0 EXTENDED 0 417018865 8 023e000000000000\nCOMMIT\n",
        "BEGIN 30\nRX 0 STANDARD 0 2015 8 0199000000000000\nCOMMIT\n",
        "BEGIN 31\nRX 0 STANDARD 0 2015 8 1014990000000000\nCOMMIT\n",
        "BEGIN 40\nRX 0 STANDARD 0 1792 8 1014990000000000\nCOMMIT\n",
        "BEGIN 50\nRX 0 STANDARD 0 1792 8 2100000000000000\nCOMMIT\n",
        "BEGIN 60\nRX 0 STANDARD 0 1792 8 2200000000000000\nCOMMIT\n",
        "BEGIN 70\nRX 0 STANDARD 0 1793 3 aabbcc\nCOMMIT\n",
        "BEGIN 80\nCOMMIT\n",
        "BEGIN 90\nRX 0 STANDARD 0 1808 3 aabbcc\nCOMMIT\n",
        "BEGIN 100\nRX 0 STANDARD 0 1794 3 112233\nCOMMIT\n",
        "BEGIN 110\nCOMMIT\n",
        "BEGIN 120\nRX 0 STANDARD 0 2015 8 0722123412341234\nCOMMIT\n",
        "BEGIN 130\nRX 0 STANDARD 0 1792 8 3001000000000000\nCOMMIT\n",
        "BEGIN 140\nRX 0 STANDARD 0 1792 8 3100000000000000\nCOMMIT\n",
        "BEGIN 150\nRX 0 STANDARD 0 1792 8 3001000000000000\nCOMMIT\n",
    );
    let output = run_batch(&scratch, input);
    for (id, data, count) in [
        (1800, "027e000000000000", 2),
        (1800, "3001000000000000", 2),
        (1800, "037f991100000000", 1),
        (900, "0107aa00", 1),
        (901, "0107cc00", 1),
        (900, "02071102", 1),
        (901, "02073302", 1),
    ] {
        assert_eq!(
            output
                .lines()
                .filter(|line| line.starts_with("OUT ")
                    && line.contains(&format!(" id={id} "))
                    && line.ends_with(&format!(" data={data}")))
                .count(),
            count,
            "{output}"
        );
    }
    let response = output
        .lines()
        .filter_map(|line| {
            let (epoch, _) = line.strip_prefix("OUT epoch=")?.split_once(' ')?;
            let epoch: u64 = epoch.parse().ok()?;
            let (_, data) = line.split_once(" data=")?;
            (epoch >= 120 && line.contains(" id=1800 ")).then_some((epoch, data))
        })
        .collect::<Vec<_>>();
    assert_eq!(
        response,
        [
            (120, "1013621234000000"),
            (130, "2100123400000000"),
            (150, "2212340000000000"),
        ],
        "{output}"
    );
    assert!(!output.contains("REJECT "), "{output}");
}

fn run_batch(scratch: &Scratch, input: &str) -> String {
    let project = scratch.0.join("project");
    let build_dir = scratch.0.join("build");
    let output = tooling::run_public_command(
        &mut tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None),
        &scratch.0,
        "production-can-build",
        Duration::from_secs(120),
    );
    assert!(output.status.success(), "{output:?}");
    let binary = tooling::native_binary(&build_dir, "ecu_host_batch");
    let logs = scratch.0.join("production-can-run");
    fs::create_dir(&logs).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut spec = ProcessSpec::for_duration(
        vec![binary.into_os_string()],
        scratch.0.clone(),
        Default::default(),
        Duration::from_secs(30),
        logs,
    )
    .unwrap();
    spec.stdin_stream = true;
    let owner = ProcessOwner::new().unwrap();
    let mut process = owner.spawn(spec, None).unwrap();
    process.write_stdin(input.as_bytes()).unwrap();
    process.close_stdin();
    let output = process.wait().unwrap();
    assert_eq!(output.status, ProcessStatus::Exited, "{output:?}");
    assert_eq!(output.exit_code, Some(0), "{}", output.output_tail());
    fs::read_to_string(output.stdout).unwrap()
}

// Verifies: SWS_CanTp_00242, 00243, 00255, 00256, 00274
// Verifies: SWS_PduR_00504
#[test]
fn active_client_switches_targets_and_isolates_inflight_transfers() {
    for server in [false, true] {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        crate::support::production_can::generate_client(
            &project,
            &scratch.0,
            tooling::native_target(),
            server,
            false,
        );
        // Commands 1/2 read both targets, 3/4 start overlapping segmented requests.
        // B gets CTS first. Response CFs arrive in reverse order. Command 5
        // cancels A, and 7/8 expose each target's callback counters and data.
        let input = concat!(
            "PROTOCOL HostBatchV2\n",
            "BEGIN 10\nRX 0 STANDARD 0 800 4 01000000\nCOMMIT\n",
            "BEGIN 20\nRX 0 STANDARD 0 1832 8 0462f190aa000000\nCOMMIT\n",
            "BEGIN 30\nRX 0 STANDARD 0 800 4 02000000\nCOMMIT\n",
            "BEGIN 40\nRX 0 STANDARD 0 1848 8 0462f191bb000000\nCOMMIT\n",
            "BEGIN 50\nRX 0 STANDARD 0 800 4 03000000\nCOMMIT\n",
            "BEGIN 60\nRX 0 STANDARD 0 800 4 04000000\nCOMMIT\n",
            "BEGIN 70\nRX 0 STANDARD 0 1832 8 3100000000000000\nCOMMIT\n",
            "BEGIN 80\nRX 0 STANDARD 0 1848 8 3000000000000000\nCOMMIT\n",
            "BEGIN 90\nRX 0 STANDARD 0 1832 8 3000000000000000\nCOMMIT\n",
            "BEGIN 100\nRX 0 STANDARD 0 1832 8 100a62f190010203\nCOMMIT\n",
            "BEGIN 110\nRX 0 STANDARD 0 1848 8 100a62f191040506\nCOMMIT\n",
            "BEGIN 120\nRX 0 STANDARD 0 1848 8 21070809b2000000\nCOMMIT\n",
            "BEGIN 130\nRX 0 STANDARD 0 1832 8 21070809a1000000\nCOMMIT\n",
            "BEGIN 140\nRX 0 STANDARD 0 800 4 05000000\nCOMMIT\n",
            "BEGIN 150\nRX 0 STANDARD 0 1832 8 3000000000000000\nCOMMIT\n",
            "BEGIN 160\nRX 0 STANDARD 0 800 4 07000000\nCOMMIT\n",
            "BEGIN 170\nRX 0 STANDARD 0 800 4 08000000\nCOMMIT\n",
            "BEGIN 180\nRX 0 STANDARD 0 1832 8 3000000000000000\nCOMMIT\n",
            "BEGIN 190\nRX 0 STANDARD 0 1848 8 3000000000000000\nCOMMIT\n",
            "BEGIN 200\nRX 0 STANDARD 0 1848 8 101062f191040506\nCOMMIT\n",
            "BEGIN 210\nRX 0 STANDARD 0 800 4 06000000\nCOMMIT\n",
            "BEGIN 220\nRX 0 STANDARD 0 1848 8 21070809b2000000\nCOMMIT\n",
            "BEGIN 230\nRX 0 STANDARD 0 800 4 0a000000\nCOMMIT\n",
            "BEGIN 240\nCOMMIT\n",
        );
        let mut input = input.to_owned();
        if server {
            input.push_str("BEGIN 250\nRX 0 STANDARD 0 1792 8 023e000000000000\nCOMMIT\n");
        }
        let output = run_batch(&scratch, &input);
        assert_eq!(
            output
                .lines()
                .any(|line| line.contains(" id=1800 ") && line.ends_with(" data=027e000000000000")),
            server,
            "{output}"
        );
        let frames = output
            .lines()
            .filter(|line| line.starts_with("OUT "))
            .filter_map(|line| {
                let id = line.split_once(" id=")?.1.split_whitespace().next()?;
                matches!(id, "1824" | "1840").then_some((id, line.split_once(" data=")?.1))
            })
            .collect::<Vec<_>>();
        assert_eq!(
            frames,
            [
                ("1824", "0322f19000000000"),
                ("1840", "0322f19100000000"),
                ("1824", "100a2ef190010100"),
                ("1840", "100a2ef191010100"),
                ("1840", "2162f191bb000000"),
                ("1824", "2162f190aa000000"),
                ("1824", "3000000000000000"),
                ("1840", "3000000000000000"),
                ("1824", "100a2ef190020200"),
                ("1824", "100a2ef190020201"),
                ("1840", "100a2ef191020200"),
                ("1824", "2162f190a1000000"),
                ("1840", "2162f191b2000000"),
                ("1840", "3000000000000000"),
                ("1840", "100a2ef191030201"),
            ],
            "{output}"
        );
        assert!(!output.contains("REJECT "), "{output}");
    }
}

#[test]
fn active_client_uses_fd_escape_length_and_segmented_frames() {
    let scratch = Scratch::new();
    crate::support::production_can::generate_client(
        &scratch.0.join("project"),
        &scratch.0,
        tooling::native_target(),
        true,
        true,
    );
    let output = run_batch(
        &scratch,
        concat!(
            "PROTOCOL HostBatchV2\n",
            "BEGIN 10\nRX 0 STANDARD 0 800 4 03000000\nCOMMIT\n",
            "BEGIN 20\nRX 0 STANDARD 1 1832 12 101062f19001020304050607\nCOMMIT\n",
            "BEGIN 30\nRX 0 STANDARD 1 1832 8 2108090a0b0ccc00\nCOMMIT\n",
            "BEGIN 40\nRX 0 STANDARD 0 800 4 09000000\nCOMMIT\n",
            "BEGIN 50\nRX 0 STANDARD 1 1832 8 3000000000000000\nCOMMIT\n",
            "BEGIN 60\nCOMMIT\n",
        ),
    );
    let frames = output
        .lines()
        .filter(|line| line.starts_with("OUT ") && line.contains(" id=1824 "))
        .map(|line| line.split_once(" data=").unwrap().1)
        .collect::<Vec<_>>();
    assert_eq!(
        frames,
        [
            "000a2ef19000000000000000",
            "3000000000000000",
            "10102ef19001010062f190cc",
            "2100000000000000"
        ],
        "{output}"
    );
    assert!(!output.contains("REJECT "), "{output}");
}
