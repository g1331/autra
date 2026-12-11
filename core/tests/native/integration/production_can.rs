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
    let build_dir = scratch.0.join("build");
    let output = tooling::run_public_command(
        &mut tooling::ecu_behavior_build_command(&project, &build_dir, "host-batch", None),
        &scratch.0,
        "production-can-build",
        Duration::from_secs(120),
    );
    assert!(output.status.success(), "{output:?}");
    let binary = tooling::native_binary(&build_dir, "ecu_host_batch");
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
    let output = fs::read_to_string(output.stdout).unwrap();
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
