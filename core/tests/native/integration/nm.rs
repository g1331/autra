//! Exercise configured CAN NM through generated host-batch programs.
use super::*;
use autosar_config_core::execution::{ProcessSpec, ProcessStatus};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

fn project(scratch: &Scratch, channels: usize, passive: bool, dem: bool) -> PathBuf {
    let sources = generate_project(scratch, channels, passive, dem);
    super::sealed_builds::host_batch(&sources, &scratch.0.join("host-batch"))
}

fn generate_project(scratch: &Scratch, channels: usize, passive: bool, dem: bool) -> PathBuf {
    let sources = crate::support::nm::sources(channels, channels, passive, dem);
    generate_from(scratch, &sources, dem)
}

fn generate_from(
    scratch: &Scratch,
    sources: &[autosar_config_core::integration::InputSource],
    dem: bool,
) -> PathBuf {
    let plan = build(sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let application = if dem {
        let path = scratch.0.join("NmObserver.c");
        fs::write(
            &path,
            r#"#include "Dem.h"
#include "Rte_Ingress.h"
#include <stdio.h>
#include <stdlib.h>

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void Ingress_Periodic(void)
{
    uint8 status;
    if (Dem_GetEventUdsStatus(1u, &status) != E_OK) {
        abort();
    }
    (void)fprintf(stderr, "nm-dtc=%02x\n", (unsigned)status);
}

Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (unsigned i = 0u; i < 4u; ++i) {
        Data[i] = 0u;
    }
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#,
        )
        .unwrap();
        path
    } else {
        let path = scratch.0.join("NmApplication.c");
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/component-pipeline/applications/Ingress.c");
        let original = fs::read_to_string(fixture).unwrap();
        fs::write(
            &path,
            original.replace("        (void)Rte_Write_Value_Value(value);\n", ""),
        )
        .unwrap();
        path
    };
    let project = scratch.0.join("project");
    prepare_project(&plan, application)
        .generate(&project)
        .unwrap();
    project
}

fn prepare_project(
    plan: &autosar_config_core::integration::ValidatedIntegrationPlan,
    application: PathBuf,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    autosar_config_core::prepare_ecu_project_with_applications(
        plan,
        tooling::native_target(),
        &[autosar_config_core::ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: application,
        }],
    )
    .unwrap()
}

pub(super) fn run(
    binary: &Path,
    directory: &Path,
    protocol: &str,
    batches: &[(u64, &str)],
    store: Option<&Path>,
) -> (String, String) {
    fs::create_dir(directory).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut args = vec![binary.as_os_str().to_owned()];
    if let Some(store) = store {
        args.extend(["--nv-store".into(), store.as_os_str().to_owned()]);
    }
    let mut spec = ProcessSpec::for_duration(
        args,
        directory.to_owned(),
        Default::default(),
        Duration::from_secs(30),
        directory.to_owned(),
    )
    .unwrap();
    spec.stdin_stream = true;
    let mut input = format!("PROTOCOL {protocol}\n");
    for (epoch, commands) in batches {
        use std::fmt::Write;
        write!(input, "BEGIN {epoch}\n{commands}COMMIT\n").unwrap();
    }
    let owner = tooling::execution_owner();
    let mut process = owner.spawn(spec, None).unwrap();
    process.write_stdin(input.as_bytes()).unwrap();
    process.close_stdin();
    let outcome = process.wait().unwrap();
    assert_eq!(outcome.status, ProcessStatus::Exited, "{outcome:?}");
    assert_eq!(outcome.exit_code, Some(0), "{}", outcome.output_tail());
    let stdout = fs::read_to_string(outcome.stdout).unwrap();
    assert!(
        stdout.contains(&format!("PROTOCOL_OK {protocol}")),
        "{stdout}"
    );
    (stdout, fs::read_to_string(outcome.stderr).unwrap())
}

pub(super) fn state(output: &str, epoch: u64, channel: u8, name: &str) -> u8 {
    let prefix = format!("NM_STATE epoch={epoch} ");
    let channel = format!("channel={channel}");
    let record = output
        .lines()
        .find(|line| {
            line.starts_with(&prefix) && line.split_whitespace().any(|field| field == channel)
        })
        .unwrap_or_else(|| panic!("missing {prefix}{channel}:\n{output}"));
    record
        .split_whitespace()
        .filter_map(|field| field.split_once('='))
        .find(|(key, _)| *key == name)
        .unwrap()
        .1
        .parse()
        .unwrap()
}

fn nm_output_epochs(text: &str) -> Vec<u64> {
    text.lines()
        .filter(|line| {
            line.starts_with("OUT ") && line.split_whitespace().any(|part| part == "id=1297")
        })
        .map(|line| {
            line.split_whitespace()
                .nth(1)
                .unwrap()
                .strip_prefix("epoch=")
                .unwrap()
                .parse()
                .unwrap()
        })
        .collect()
}

#[test]
fn aborted_and_reasserted_modes_reconcile_the_bus() {
    let scratch = Scratch::new();
    let mut sources = crate::support::nm::cansm_services(false);
    crate::support::nm::enable_car_wake_up(&mut sources);
    let plan = build(&sources).unwrap();
    let application = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/bsw-contracts/nm_mode_transitions.c");
    let project = scratch.0.join("project");
    prepare_project(&plan, application)
        .generate(&project)
        .unwrap();
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    let (trace, messages) = run(
        &binary,
        &scratch.0.join("mode-transitions"),
        "HostBatchV3",
        &[(20, "")],
        None,
    );
    assert!(trace.contains("COMMIT_OK"), "{trace}");
    assert!(
        messages
            .lines()
            .any(|line| line == "nm-mode-transitions=ok"),
        "{messages}"
    );
}

#[test]
fn reference_handoff_negotiates_v2_after_the_v3_banner() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::nm::sources(1, 1, false, true)).unwrap();
    let [(_, source)] = plan.application_seed_files().unwrap().try_into().unwrap();
    let application = scratch.0.join("Ingress.c");
    fs::write(&application, source).unwrap();
    let mut files = prepare_project(&plan, application).into_files();

    // Give the reference application a startup communication policy. The
    // verifier still negotiates V2 and sends unmodified reference transactions.
    let (_, runtime) = files
        .iter_mut()
        .find(|(path, _)| path == "generated/src/Ecu_RuntimeConfig.c")
        .unwrap();
    let mut source = String::from_utf8(std::mem::take(runtime)).unwrap();
    let startup = source
        .find("static RTE_Ecu_SEC_CODE Std_ReturnType\nEcu_StartCommunication(void)")
        .unwrap();
    let ready = startup + source[startup..].find("    return E_OK;\n}").unwrap();
    source.insert_str(
        ready,
        r#"    /* Complete the initial SLEEP handshake before requesting communication. */
    CanSM_MainFunction();
    Can_MainFunction_Mode();
    CanSM_MainFunction();
    if (ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_FULL_COMMUNICATION) != E_OK) {
        return E_NOT_OK;
    }
    for (uint8 step = 0u; step < 3u; ++step) {
        CanSM_MainFunction();
        Can_MainFunction_Mode();
    }
"#,
    );
    *runtime = source.into_bytes();
    let project = scratch.0.join("project");
    crate::support::mainline::write_files(&project, &files);
    let report = autosar_config_core::integration::verify_ecu_project(
        &files,
        &project,
        &tooling::execution_settings(),
        &tooling::execution_owner(),
    )
    .unwrap_or_else(|error| panic!("{error}"));
    assert!(report.passed, "{}", report.log);
    assert!(
        report
            .log
            .to_string()
            .contains("HostBatchV2 reference echo")
    );
}

#[test]
fn generated_non_pn_transceiver_reaches_full_communication() {
    let scratch = Scratch::new();
    let project = generate_from(&scratch, &crate::support::nm::transceiver(), false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    let (trace, _) = run(
        &binary,
        &scratch.0.join("transceiver"),
        "HostBatchV3",
        &[(0, ""), (20, "COMM 0 FULL\n"), (60, "")],
        None,
    );
    assert_eq!(state(&trace, 60, 0, "comm_mode"), 2, "{trace}");
}

#[test]
fn nonzero_driver_id_uses_the_only_controller_slot() {
    let scratch = Scratch::new();
    let project = generate_project(&scratch, 1, false, false);
    // The ARXML profile requires dense controller IDs. Exercise the C boundary
    // by changing the symbolic ID consumed by the driver and host route tables.
    let config = project.join("generated/include/Can_Cfg.h");
    let source = fs::read_to_string(&config).unwrap();
    let mut replaced = 0usize;
    let changed = source
        .lines()
        .map(|line| {
            if let Some(rest) = line.strip_prefix("#define CanConf_CanController_Controller")
                && rest.starts_with(' ')
                && rest.trim_start().starts_with("0u")
            {
                replaced += 1;
                line.replacen("0u", "1u", 1)
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    assert_eq!(replaced, 1, "{source}");
    assert_ne!(source, changed);
    fs::write(config, changed).unwrap();
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    let (trace, _) = run(
        &binary,
        &scratch.0.join("sparse-controller"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "RX 1 STANDARD 0 1296 4 0900ffff\n"),
            (8, ""),
            (18, "COMM 0 FULL\n"),
            (30, ""),
            (31, "MODE 1 BUS_OFF_HOLD\n"),
            (60, ""),
            (61, "MODE 1 BUS_OFF_CLEAR\n"),
            (120, ""),
        ],
        None,
    );
    assert!(
        !trace.contains("REJECT") && !trace.contains("COMMIT_ERROR"),
        "{trace}"
    );
    assert_eq!(state(&trace, 0, 0, "controller"), 1, "{trace}");
    assert_eq!(state(&trace, 8, 0, "cannm"), 5, "{trace}");
    assert_eq!(state(&trace, 30, 0, "comm_mode"), 2, "{trace}");
    assert!(state(&trace, 60, 0, "bor_count") >= 2, "{trace}");
    assert_eq!(state(&trace, 120, 0, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 120, 0, "bor_count"), 0, "{trace}");
}

#[test]
fn active_network_cycles_and_persists_bus_off_dtc() {
    let scratch = Scratch::new();
    let binary = project(&scratch, 1, false, true);
    let store = scratch.0.join("store");
    fs::create_dir(&store).unwrap();
    let (trace, dtc) = run(
        &binary,
        &scratch.0.join("active"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "COMM 0 FULL\n"),
            (5, ""),
            (6, ""),
            (15, ""),
            (16, ""),
            (17, "COMM 0 NO\n"),
            (27, "RX 0 STANDARD 0 1296 4 0900ffff\n"),
            (40, ""),
            (41, "RX 0 STANDARD 0 1296 4 0901ffff\n"),
            (70, ""),
            (71, "RX 0 STANDARD 0 1296 4 0900ffff\n"),
            (120, ""),
            (121, "COMM 0 FULL\n"),
            (145, ""),
            (146, "MODE 0 BUS_OFF\n"),
            (149, ""),
            (150, ""),
            (151, "MODE 0 BUS_OFF_HOLD\n"),
            (161, ""),
            (162, "MODE 0 BUS_OFF_CLEAR\n"),
            (170, ""),
            (180, ""),
            (220, ""),
            (221, "COMM 0 NO\n"),
            (275, ""),
        ],
        Some(&store),
    );
    assert!(
        !trace.contains("REJECT") && !trace.contains("COMMIT_ERROR"),
        "{trace}"
    );
    // Initial SLEEP must complete before waking. Nm sees FULL one cycle after CanSM.
    assert_eq!(state(&trace, 5, 0, "cansm"), 2);
    // Verifies: SWS_CanNm_00111 (Ready Sleep at 40, RMR RX moves to Repeat at 41).
    for (epoch, expected) in [
        (0, 1),
        (5, 1),
        (6, 5),
        (15, 5),
        (16, 4),
        (17, 3),
        (40, 3),
        (41, 5),
        (70, 2),
        (71, 5),
        (120, 1),
    ] {
        assert_eq!(
            state(&trace, epoch, 0, "cannm"),
            expected,
            "epoch {epoch}\n{trace}"
        );
    }
    assert_eq!(state(&trace, 70, 0, "comm_mode"), 1);
    assert_eq!(state(&trace, 120, 0, "comm_mode"), 0);
    assert_eq!(state(&trace, 149, 0, "bor_count"), 1);
    assert_eq!(state(&trace, 149, 0, "cansm"), 3);
    assert_eq!(state(&trace, 150, 0, "cansm"), 2);
    assert!(state(&trace, 161, 0, "bor_count") >= 2);
    assert_eq!(state(&trace, 170, 0, "comm_mode"), 1);
    assert_eq!(state(&trace, 180, 0, "comm_mode"), 2);
    assert_eq!(state(&trace, 220, 0, "bor_count"), 0);
    let tx = nm_output_epochs(&trace);
    assert!(tx.iter().any(|epoch| (5..=15).contains(epoch)), "{trace}");
    assert!(
        tx.iter().all(|epoch| !(151..=170).contains(epoch)),
        "{trace}"
    );
    let statuses: Vec<_> = dtc
        .lines()
        .filter_map(|line| line.strip_prefix("nm-dtc="))
        .map(|status| u8::from_str_radix(status, 16).unwrap())
        .collect();
    assert!(statuses.iter().any(|status| status & 0x09 == 0x09), "{dtc}");
    assert_eq!(statuses.last().unwrap() & 0x09, 0x08, "{dtc}");
    let (legacy, restart) = run(
        &binary,
        &scratch.0.join("restart"),
        "HostBatchV2",
        &[(50, "")],
        Some(&store),
    );
    assert!(
        !legacy.contains("NM_STATE") && legacy.contains("COMMIT_OK"),
        "{legacy}"
    );
    let persisted = restart
        .lines()
        .find_map(|line| line.strip_prefix("nm-dtc="))
        .unwrap();
    assert_eq!(
        u8::from_str_radix(persisted, 16).unwrap() & 0x08,
        0x08,
        "{restart}"
    );
}

#[test]
fn passive_network_wakes_from_a_remote_frame_without_nm_transmit() {
    let scratch = Scratch::new();
    let binary = project(&scratch, 1, true, false);
    let (trace, _) = run(
        &binary,
        &scratch.0.join("passive"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "RX 0 STANDARD 0 1296 4 0900ffff\n"),
            (8, ""),
            (19, ""),
            (60, ""),
        ],
        None,
    );
    for (epoch, expected) in [(0, 1), (8, 5), (19, 3), (60, 1)] {
        assert_eq!(state(&trace, epoch, 0, "cannm"), expected, "{trace}");
    }
    assert!(nm_output_epochs(&trace).is_empty(), "{trace}");
}

#[test]
fn independent_channels_and_v3_rejection() {
    let scratch = Scratch::new();
    let binary = project(&scratch, 2, false, false);
    let (trace, _) = run(
        &binary,
        &scratch.0.join("multi"),
        "HostBatchV3",
        &[
            (1, "COMM 0 FULL\nCOMM 1 FULL\n"),
            (30, ""),
            (31, "COMM 1 NO\n"),
            (90, ""),
            (91, "COMM 0 NO\nMODE 1 BUS_OFF_HOLD extra\n"),
            (92, "COMM 256 FULL\n"),
            (93, "COMM 99 FULL\n"),
            (94, ""),
        ],
        None,
    );
    // Verifies: SWS_CanSM_00167, 00266
    assert_eq!(state(&trace, 30, 0, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 30, 1, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 90, 0, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 90, 1, "comm_mode"), 0, "{trace}");
    assert_eq!(state(&trace, 30, 0, "cannm"), 4, "{trace}");
    assert_eq!(state(&trace, 30, 1, "cannm"), 4, "{trace}");
    assert_eq!(state(&trace, 90, 0, "cannm"), 4, "{trace}");
    assert_eq!(state(&trace, 90, 1, "cannm"), 1, "{trace}");
    assert_eq!(state(&trace, 94, 0, "cannm"), 4, "{trace}");
    assert!(
        trace
            .lines()
            .filter(|line| line.starts_with("REJECT "))
            .count()
            >= 3,
        "{trace}"
    );
}

#[test]
fn secondary_controller_fault_recovers_the_whole_network() {
    let scratch = Scratch::new();
    let sources = crate::support::nm::grouped_controllers();
    let project = generate_from(&scratch, &sources, false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    // Driver IDs deliberately run in reverse CanIf order. Fault driver 0 (CanIf 1).
    let (trace, _) = run(
        &binary,
        &scratch.0.join("grouped"),
        "HostBatchV3",
        &[
            (1, "COMM 0 FULL\n"),
            (30, ""),
            (31, "MODE 0 BUS_OFF_HOLD\n"),
            (40, ""),
            (41, "MODE 0 BUS_OFF_CLEAR\n"),
            (65, ""),
            (105, ""),
        ],
        None,
    );
    assert!(
        !trace.contains("REJECT") && !trace.contains("COMMIT_ERROR"),
        "{trace}"
    );
    assert_eq!(state(&trace, 30, 0, "controller"), 1, "{trace}");
    assert_eq!(state(&trace, 30, 0, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 40, 0, "comm_mode"), 1, "{trace}");
    assert!(state(&trace, 40, 0, "bor_count") > 0, "{trace}");
    assert_eq!(state(&trace, 65, 0, "comm_mode"), 2, "{trace}");
    assert_eq!(state(&trace, 105, 0, "bor_count"), 0, "{trace}");
    assert_eq!(
        trace.lines().filter(|l| l.starts_with("NM_STATE ")).count(),
        7,
        "{trace}"
    );
}

#[test]
fn static_pn_filters_and_keeps_the_channel_requested_until_expiry() {
    let scratch = Scratch::new();
    let sources = crate::support::nm::partial_network();
    let project = generate_from(&scratch, &sources, false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    let (trace, _) = run(
        &binary,
        &scratch.0.join("static-pn"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "RX 0 STANDARD 0 1296 4 0900ff01\n"),
            (9, ""),
            (10, "RX 0 STANDARD 0 1296 4 0940ff01\n"),
            (18, "RX 0 STANDARD 0 1296 4 0940ff01\n"),
            (26, ""),
            (34, ""),
            (85, ""),
        ],
        None,
    );
    assert_eq!(state(&trace, 9, 0, "cannm"), 1, "{trace}");
    assert_eq!(state(&trace, 26, 0, "cannm"), 4, "{trace}");
    assert_eq!(state(&trace, 34, 0, "cannm"), 3, "{trace}");
    assert_eq!(state(&trace, 85, 0, "cannm"), 1, "{trace}");
    assert!(
        trace
            .lines()
            .any(|line| line.ends_with("id=1297 length=4 data=0740ff00")),
        "{trace}"
    );
}

#[test]
fn com_user_data_is_sent_in_the_nm_frame() {
    let scratch = Scratch::new();
    let sources = crate::support::nm::user_data();
    let project = generate_from(&scratch, &sources, false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));
    let (trace, _) = run(
        &binary,
        &scratch.0.join("nm-com"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "COMM 0 FULL\n"),
            (10, "RX 0 STANDARD 0 800 4 78563412\n"),
            (30, ""),
        ],
        None,
    );
    assert!(
        trace
            .lines()
            .any(|line| line.ends_with("id=1297 length=4 data=78563412")),
        "{trace}"
    );
    assert!(
        !trace
            .lines()
            .any(|line| line.starts_with("OUT ") && line.contains(" id=801 ")),
        "{trace}"
    );
}

#[derive(Clone, Debug)]
struct BridgedFrame {
    format: String,
    fd: u8,
    id: u32,
    length: u8,
    data_hex: String,
    bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug)]
struct BridgedNmState {
    channel: u8,
    comm_mode: u8,
    cannm: u8,
    bor_count: u8,
}

struct InteractiveEcu {
    child: std::process::Child,
    stdin: std::process::ChildStdin,
    stdout: std::io::BufReader<std::process::ChildStdout>,
}

impl InteractiveEcu {
    fn spawn(binary: &Path, workdir: &Path) -> Self {
        use std::io::{BufRead, Write};
        use std::process::{Command, Stdio};
        fs::create_dir_all(workdir).unwrap();
        let mut child = super::tooling::spawn_command_retry_busy(
            Command::new(binary)
                .current_dir(workdir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null()),
        )
        .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = std::io::BufReader::new(child.stdout.take().unwrap());
        stdin.write_all(b"PROTOCOL HostBatchV3\n").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        loop {
            line.clear();
            let n = stdout.read_line(&mut line).unwrap();
            assert!(n > 0, "ECU exited before PROTOCOL_OK HostBatchV3");
            if line.contains("PROTOCOL_OK HostBatchV3") {
                break;
            }
        }
        Self {
            child,
            stdin,
            stdout,
        }
    }

    fn send_step(&mut self, epoch: u64, commands: &str) {
        use std::io::Write;
        write!(self.stdin, "BEGIN {epoch}\n{commands}COMMIT\n").unwrap();
        self.stdin.flush().unwrap();
    }

    fn recv_step(&mut self, epoch: u64, sent: &str) -> (Vec<BridgedFrame>, Vec<BridgedNmState>) {
        use std::io::BufRead;
        let mut frames = Vec::new();
        let mut states = Vec::new();
        loop {
            let mut line = String::new();
            let n = self.stdout.read_line(&mut line).unwrap();
            assert!(
                n > 0,
                "ECU exited prematurely at epoch {epoch} after:\n{sent}"
            );
            let trimmed = line.trim();
            if trimmed.starts_with("COMMIT_OK") {
                break;
            }
            assert!(
                !trimmed.starts_with("COMMIT_ERROR") && !trimmed.starts_with("REJECT"),
                "host batch error at epoch {epoch}: {trimmed}\nsent:\n{sent}"
            );
            if trimmed.starts_with("OUT ") {
                let mut format = String::new();
                let mut fd = 0u8;
                let mut id = 0u32;
                let mut length = 0u8;
                let mut data_hex = String::new();
                for token in trimmed.split_whitespace() {
                    if let Some((k, v)) = token.split_once('=') {
                        match k {
                            "format" => format = v.to_owned(),
                            "fd" => fd = v.parse().unwrap(),
                            "id" => id = v.parse().unwrap(),
                            "length" => length = v.parse().unwrap(),
                            "data" => data_hex = v.to_owned(),
                            _ => {}
                        }
                    }
                }
                let bytes = if data_hex == "-" {
                    Vec::new()
                } else {
                    hex::decode(&data_hex).unwrap()
                };
                frames.push(BridgedFrame {
                    format,
                    fd,
                    id,
                    length,
                    data_hex,
                    bytes,
                });
            } else if trimmed.starts_with("NM_STATE ") {
                let mut channel = 0u8;
                let mut comm_mode = 0u8;
                let mut cannm = 0u8;
                let mut bor_count = 0u8;
                for token in trimmed.split_whitespace() {
                    if let Some((k, v)) = token.split_once('=') {
                        match k {
                            "channel" => channel = v.parse().unwrap(),
                            "comm_mode" => comm_mode = v.parse().unwrap(),
                            "cannm" => cannm = v.parse().unwrap(),
                            "bor_count" => bor_count = v.parse().unwrap(),
                            _ => {}
                        }
                    }
                }
                states.push(BridgedNmState {
                    channel,
                    comm_mode,
                    cannm,
                    bor_count,
                });
            }
        }
        (frames, states)
    }

    fn shutdown(mut self) {
        drop(self.stdin);
        let status = self.child.wait().unwrap();
        assert!(status.success(), "ECU shutdown status: {status:?}");
    }
}

fn build_oseknm_node(
    scratch: &Scratch,
    tag: &str,
    spec: &crate::support::nm::OsekNmFixtureSpec,
) -> PathBuf {
    let sources = crate::support::nm::osek_nm_sources(spec);
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{tag}: {issues:#?}"));
    let app = scratch.0.join(format!("OsekNmApp_{tag}.c"));
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/component-pipeline/applications/Ingress.c");
    let original = fs::read_to_string(fixture).unwrap();
    fs::write(
        &app,
        original.replace("        (void)Rte_Write_Value_Value(value);\n", ""),
    )
    .unwrap();
    let project = scratch.0.join(format!("project_{tag}"));
    prepare_project(&plan, app).generate(&project).unwrap();
    super::sealed_builds::host_batch(&project, &scratch.0.join(format!("host-batch_{tag}")))
}

#[test]
fn oseknm_three_node_ring_dropout_sleep_wakeup_busoff_and_peer_metadata_sil() {
    let scratch = Scratch::new();
    let mut spec_a = crate::support::nm::OsekNmFixtureSpec {
        node_id: 0x01,
        base_id: 0x400,
        max_offset: 0xFF,
        use_mask: false,
        extended: false,
        passive: false,
        t_typ_ms: 5,
        t_max_ms: 15,
        t_error_ms: 20,
        t_wait_bus_sleep_ms: 15,
    };
    let bin_a = build_oseknm_node(&scratch, "node_a", &spec_a);
    spec_a.node_id = 0x02;
    let bin_b = build_oseknm_node(&scratch, "node_b", &spec_a);
    spec_a.node_id = 0x03;
    let bin_c = build_oseknm_node(&scratch, "node_c", &spec_a);

    let mut nodes = [
        InteractiveEcu::spawn(&bin_a, &scratch.0.join("run_a")),
        InteractiveEcu::spawn(&bin_b, &scratch.0.join("run_b")),
        InteractiveEcu::spawn(&bin_c, &scratch.0.join("run_c")),
    ];

    let mut epoch = 0u64;
    let mut pending_rx = [String::new(), String::new(), String::new()];
    let mut muted = [false; 3];
    let mut last_states = [BridgedNmState {
        channel: 0,
        comm_mode: 0,
        cannm: 1,
        bor_count: 0,
    }; 3];

    let mut step_bus = |extra: [&str; 3],
                        nodes: &mut [InteractiveEcu; 3],
                        pending_rx: &mut [String; 3],
                        muted: [bool; 3],
                        last_states: &mut [BridgedNmState; 3]|
     -> Vec<(usize, BridgedFrame)> {
        epoch += 1;
        let mut emitted = Vec::new();
        let mut next_rx = [String::new(), String::new(), String::new()];
        // Dispatch epoch in parallel to all 3 ECU processes before collecting receipts.
        let mut sent_cmds = [String::new(), String::new(), String::new()];
        for i in 0..3 {
            let mut cmd = std::mem::take(&mut pending_rx[i]);
            cmd.push_str(extra[i]);
            nodes[i].send_step(epoch, &cmd);
            sent_cmds[i] = cmd;
        }
        for i in 0..3 {
            let (frames, states) = nodes[i].recv_step(epoch, &sent_cmds[i]);
            if let Some(st) = states.iter().find(|s| s.channel == 0) {
                last_states[i] = *st;
            }
            for f in frames {
                if !muted[i] && (0x400..=0x4FF).contains(&f.id) {
                    for (j, dest_rx) in next_rx.iter_mut().enumerate() {
                        if j != i && !muted[j] {
                            use std::fmt::Write;
                            writeln!(
                                dest_rx,
                                "RX 0 {} {} {} {} {}",
                                f.format, f.fd, f.id, f.length, f.data_hex
                            )
                            .unwrap();
                        }
                    }
                }
                emitted.push((i, f));
            }
        }
        *pending_rx = next_rx;
        emitted
    };

    // 1. Logical Ring Formation & Token Circulation: A(0x01) -> B(0x02) -> C(0x03) -> A(0x01).
    let mut ring_edges = std::collections::BTreeSet::new();
    for step_idx in 0..70 {
        let extra = if step_idx == 0 {
            ["COMM 0 FULL\n", "COMM 0 FULL\n", "COMM 0 FULL\n"]
        } else {
            ["", "", ""]
        };
        for (sender, f) in step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states) {
            if f.bytes.len() >= 2 && (f.bytes[1] & 0x07) == 0x02 {
                ring_edges.insert((sender, f.id, f.bytes[0]));
            }
        }
        if last_states.iter().all(|s| s.comm_mode == 2 && s.cannm == 4)
            && ring_edges.contains(&(0, 0x401, 0x02))
            && ring_edges.contains(&(1, 0x402, 0x03))
            && ring_edges.contains(&(2, 0x403, 0x01))
        {
            break;
        }
    }
    for (i, st) in last_states.iter().enumerate() {
        assert_eq!(st.comm_mode, 2, "node {i} should be FULL_COM");
        assert_eq!(st.cannm, 4, "node {i} should be NM_STATE_NORMAL_OPERATION");
    }
    assert!(
        ring_edges.contains(&(0, 0x401, 0x02)),
        "missing A->B ring: {ring_edges:?}"
    );
    assert!(
        ring_edges.contains(&(1, 0x402, 0x03)),
        "missing B->C ring: {ring_edges:?}"
    );
    assert!(
        ring_edges.contains(&(2, 0x403, 0x01)),
        "missing C->A ring: {ring_edges:?}"
    );

    // 2. Node B Dropout -> T_Max -> 2-node ring A <-> C -> B re-entry via skipped-node Alive -> 3-node ring restored.
    muted[1] = true;
    let mut two_node_edges = std::collections::BTreeSet::new();
    for _ in 0..60 {
        for (sender, f) in step_bus(
            ["", "", ""],
            &mut nodes,
            &mut pending_rx,
            muted,
            &mut last_states,
        ) {
            if f.bytes.len() >= 2 && (f.bytes[1] & 0x07) == 0x02 {
                two_node_edges.insert((sender, f.id, f.bytes[0]));
            }
        }
        if two_node_edges.contains(&(0, 0x401, 0x03)) && two_node_edges.contains(&(2, 0x403, 0x01))
        {
            break;
        }
    }
    assert!(
        two_node_edges.contains(&(0, 0x401, 0x03)) && two_node_edges.contains(&(2, 0x403, 0x01)),
        "expected 2-node ring A<->C after B dropout: {two_node_edges:?}"
    );

    muted[1] = false;
    let mut b_sent_alive = false;
    let mut restored_edges = std::collections::BTreeSet::new();
    for _ in 0..60 {
        for (sender, f) in step_bus(
            ["", "", ""],
            &mut nodes,
            &mut pending_rx,
            muted,
            &mut last_states,
        ) {
            if f.bytes.len() >= 2 {
                let kind = f.bytes[1] & 0x07;
                if sender == 1 && kind == 0x01 {
                    b_sent_alive = true;
                }
                if kind == 0x02 {
                    restored_edges.insert((sender, f.id, f.bytes[0]));
                }
            }
        }
        if b_sent_alive
            && restored_edges.contains(&(0, 0x401, 0x02))
            && restored_edges.contains(&(1, 0x402, 0x03))
            && restored_edges.contains(&(2, 0x403, 0x01))
        {
            break;
        }
    }
    assert!(
        b_sent_alive,
        "Node B should emit Alive on re-entry when skipped"
    );
    assert!(
        restored_edges.contains(&(0, 0x401, 0x02))
            && restored_edges.contains(&(1, 0x402, 0x03))
            && restored_edges.contains(&(2, 0x403, 0x01)),
        "expected restored 3-node ring A->B->C->A: {restored_edges:?}"
    );

    // 3a. Partial Sleep Refusal: A & B release, C stays FULL -> all 3 remain awake, NO Sleep.Ack!
    let mut saw_premature_ack = false;
    for step_idx in 0..25 {
        let extra = if step_idx == 0 {
            ["COMM 0 NO\n", "COMM 0 NO\n", ""]
        } else {
            ["", "", ""]
        };
        for (_, f) in step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states) {
            if f.bytes.len() >= 2 && (f.bytes[1] & 0x20) != 0 {
                saw_premature_ack = true;
            }
        }
    }
    assert!(
        !saw_premature_ack,
        "Sleep.Ack must not be issued while C is awake"
    );
    for (i, st) in last_states.iter().enumerate() {
        assert_eq!(
            st.comm_mode, 2,
            "node {i} must stay FULL_COM while C is awake"
        );
        assert_ne!(st.cannm, 1, "node {i} must not sleep while C is awake");
    }

    // 3b. Cooperative Sleep Handshake: C releases -> Sleep.Ind -> Sleep.Ack -> T_WaitBusSleep -> NMBusSleep & NO_COM.
    let mut saw_sleep_ind = false;
    let mut saw_sleep_ack = false;
    let mut saw_prepare_sleep = [false; 3];
    for step_idx in 0..100 {
        let extra = if step_idx == 0 {
            ["", "", "COMM 0 NO\n"]
        } else {
            ["", "", ""]
        };
        for (_, f) in step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states) {
            if f.bytes.len() >= 2 {
                if (f.bytes[1] & 0x10) != 0 {
                    saw_sleep_ind = true;
                }
                if (f.bytes[1] & 0x30) == 0x30 {
                    saw_sleep_ack = true;
                }
            }
        }
        for i in 0..3 {
            if last_states[i].cannm == 2 {
                saw_prepare_sleep[i] = true;
            }
        }
        if last_states.iter().all(|s| s.cannm == 1 && s.comm_mode == 0) {
            break;
        }
    }
    assert!(
        saw_sleep_ind,
        "expected Sleep.Ind frames during cooperative sleep"
    );
    assert!(
        saw_sleep_ack,
        "expected Sleep.Ack frame during cooperative sleep"
    );
    assert_eq!(
        saw_prepare_sleep,
        [true, true, true],
        "all 3 nodes must pass through PREPARE_BUS_SLEEP"
    );
    for (i, st) in last_states.iter().enumerate() {
        assert_eq!(st.cannm, 1, "node {i} should reach NM_STATE_BUS_SLEEP");
        assert_eq!(
            st.comm_mode, 0,
            "node {i} should reach COMM_NO_COMMUNICATION"
        );
    }

    // 4a. Local wakeup on A + Remote wakeup on B & C from NMBusSleep (via range-matched wake_nm_receiver!).
    let mut woken_ring = std::collections::BTreeSet::new();
    for step_idx in 0..60 {
        let extra = if step_idx == 0 {
            ["COMM 0 FULL\n", "", ""]
        } else {
            ["", "", ""]
        };
        for (sender, f) in step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states) {
            if f.bytes.len() >= 2 && (f.bytes[1] & 0x07) == 0x02 {
                woken_ring.insert((sender, f.id, f.bytes[0]));
            }
        }
        if last_states.iter().all(|s| s.comm_mode == 2 && s.cannm == 4)
            && woken_ring.contains(&(0, 0x401, 0x02))
            && woken_ring.contains(&(1, 0x402, 0x03))
            && woken_ring.contains(&(2, 0x403, 0x01))
        {
            break;
        }
    }
    for (i, st) in last_states.iter().enumerate() {
        assert_eq!(st.comm_mode, 2, "node {i} should wake to FULL_COM");
        assert_eq!(
            st.cannm, 4,
            "node {i} should be in NM_STATE_NORMAL_OPERATION after wake"
        );
    }
    assert!(
        woken_ring.contains(&(0, 0x401, 0x02))
            && woken_ring.contains(&(1, 0x402, 0x03))
            && woken_ring.contains(&(2, 0x403, 0x01)),
        "expected 3-node ring after remote wakeup: {woken_ring:?}"
    );

    // 4b. Wakeup mid-NMTwbsNormal aborts sleep and returns all 3 nodes to NMNormal!
    let mut entered_twbs = false;
    for step_idx in 0..60 {
        let extra = if step_idx == 0 {
            ["COMM 0 NO\n", "", ""]
        } else {
            ["", "", ""]
        };
        step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states);
        if last_states.iter().all(|s| s.cannm == 2) {
            entered_twbs = true;
            break;
        }
    }
    assert!(
        entered_twbs,
        "all 3 nodes should enter NMTwbsNormal before mid-sleep wakeup"
    );
    for step_idx in 0..20 {
        let extra = if step_idx == 0 {
            ["COMM 0 FULL\n", "COMM 0 FULL\n", "COMM 0 FULL\n"]
        } else {
            ["", "", ""]
        };
        step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states);
    }
    for (i, st) in last_states.iter().enumerate() {
        assert_eq!(
            st.cannm, 4,
            "node {i} must abort WaitBusSleep back to NMNormal"
        );
        assert_eq!(
            st.comm_mode, 2,
            "node {i} must stay FULL_COM after mid-sleep wake"
        );
    }

    // 5. Bus-Off -> LimpHome -> CanSM BOR recovery back into 3-node ring!
    for step_idx in 0..35 {
        let extra = if step_idx == 0 {
            ["", "MODE 0 BUS_OFF_HOLD\n", ""]
        } else {
            ["", "", ""]
        };
        step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states);
        if last_states[1].bor_count > 0 {
            break;
        }
    }
    assert!(
        last_states[1].bor_count > 0,
        "Node B should record Bus-Off recovery count"
    );

    let mut b_sent_limphome = false;
    let mut post_bor_ring = std::collections::BTreeSet::new();
    for step_idx in 0..120 {
        let extra = if step_idx == 0 {
            ["", "MODE 0 BUS_OFF_CLEAR\n", ""]
        } else {
            ["", "", ""]
        };
        for (sender, f) in step_bus(extra, &mut nodes, &mut pending_rx, muted, &mut last_states) {
            if f.bytes.len() >= 2 {
                let kind = f.bytes[1] & 0x07;
                if sender == 1 && kind == 0x04 {
                    b_sent_limphome = true;
                }
                if kind == 0x02 && last_states[1].bor_count == 0 && b_sent_limphome {
                    post_bor_ring.insert((sender, f.id, f.bytes[0]));
                }
            }
        }
        if b_sent_limphome
            && last_states[1].bor_count == 0
            && last_states[1].comm_mode == 2
            && post_bor_ring.contains(&(0, 0x401, 0x02))
            && post_bor_ring.contains(&(1, 0x402, 0x03))
            && post_bor_ring.contains(&(2, 0x403, 0x01))
        {
            break;
        }
    }
    assert!(
        b_sent_limphome,
        "Node B should emit LimpHome frame during BOR recovery"
    );
    assert_eq!(
        last_states[1].bor_count, 0,
        "Node B BOR count should clear after recovery"
    );
    assert_eq!(
        last_states[1].comm_mode, 2,
        "Node B should return to FULL_COM"
    );
    assert!(
        post_bor_ring.contains(&(0, 0x401, 0x02))
            && post_bor_ring.contains(&(1, 0x402, 0x03))
            && post_bor_ring.contains(&(2, 0x403, 0x01)),
        "Node B must rejoin 3-node ring after LimpHome recovery: {post_bor_ring:?}"
    );

    for node in nodes {
        node.shutdown();
    }
}

#[test]
fn oseknm_peer_metadata_accepts_multiple_peers_and_rejects_fd_and_out_of_range() {
    let scratch = Scratch::new();
    let spec = crate::support::nm::OsekNmFixtureSpec {
        node_id: 0x01,
        base_id: 0x400,
        max_offset: 0x0F,
        use_mask: true,
        extended: false,
        passive: false,
        t_typ_ms: 5,
        t_max_ms: 15,
        t_error_ms: 20,
        t_wait_bus_sleep_ms: 15,
    };
    let mut sources = crate::support::nm::osek_nm_sources(&spec);
    // Enable CAN FD baudrate on the controller so an injected FD frame passes host_frame_shape
    // and is rejected by CanIf/OsekNm Classical-CAN filtering.
    crate::support::mainline::enable_can_fd(&mut sources, "");
    let project = generate_from(&scratch, &sources, false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));

    // 1. Sleeping ECU must ignore FD frame (0x405 FD=1) and out-of-range ID (0x420) and stay BUS_SLEEP.
    // 2. Peer 0x05 (0x405, FD=0) wakes it; while awake, FD frame 0x403 (FD=1) and out-of-range 0x420
    //    must STILL be ignored by CanIf/OsekNm while peer 0x05 sets successor to 0x05 (Ring dest=0x05).
    // 3. Closer Classical peer 0x02 (0x402, FD=0) then updates successor to 0x02 (Ring dest=0x02)!
    let (trace, _) = run(
        &binary,
        &scratch.0.join("metadata-check"),
        "HostBatchV3",
        &[
            (0, ""),
            (1, "RX 0 STANDARD 1 1029 8 0501ffffffffffff\n"),
            (2, "RX 0 STANDARD 0 1056 8 2001ffffffffffff\n"),
            (10, ""),
            (11, "RX 0 STANDARD 0 1029 8 0501ffffffffffff\n"),
            (12, "COMM 0 FULL\n"),
            (
                16,
                "RX 0 STANDARD 0 1029 8 0501ffffffffffff\nRX 0 STANDARD 1 1027 8 0301ffffffffffff\nRX 0 STANDARD 0 1056 8 2001ffffffffffff\n",
            ),
            (23, ""),
            (24, "RX 0 STANDARD 0 1026 8 0201ffffffffffff\n"),
            (26, "RX 0 STANDARD 0 1026 8 0102ffffffffffff\n"),
            (34, ""),
        ],
        None,
    );
    assert_eq!(
        state(&trace, 10, 0, "cannm"),
        1,
        "FD and out-of-range frames must not wake OsekNm:\n{trace}"
    );
    assert_eq!(
        state(&trace, 23, 0, "cannm"),
        4,
        "Peer 0x05 Classical frame should wake and drive OsekNm:\n{trace}"
    );
    assert_eq!(
        state(&trace, 34, 0, "cannm"),
        4,
        "Peer 0x02 Classical frame should continue driving OsekNm:\n{trace}"
    );
    assert!(
        trace
            .lines()
            .any(|l| l.starts_with("OUT ") && l.contains(" id=1025 ") && l.contains(" data=0502")),
        "expected Ring addressed to peer 0x05 decoded from CAN_ID_32 metadata (ignoring FD 0x03):\n{trace}"
    );
    assert!(
        !trace
            .lines()
            .any(|l| l.starts_with("OUT ") && l.contains(" id=1025 ") && l.contains(" data=0302")),
        "FD frame from 0x403 must never be admitted into OsekNm ring:\n{trace}"
    );
    assert!(
        trace
            .lines()
            .any(|l| l.starts_with("OUT ") && l.contains(" id=1025 ") && l.contains(" data=0202")),
        "expected Ring updated to closer peer 0x02 decoded from CAN_ID_32 metadata:\n{trace}"
    );
}

#[test]
fn dual_bus_nm_coexistence_isolates_cannm_and_oseknm_channels() {
    let scratch = Scratch::new();
    let spec = crate::support::nm::OsekNmFixtureSpec {
        node_id: 0x01,
        base_id: 0x400,
        max_offset: 0xFF,
        use_mask: false,
        extended: false,
        passive: false,
        t_typ_ms: 5,
        t_max_ms: 15,
        t_error_ms: 20,
        t_wait_bus_sleep_ms: 15,
    };
    let sources = crate::support::nm::dual_bus_nm_sources(&spec);
    let project = generate_from(&scratch, &sources, false);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch"));

    // multichannel_sources(2) binds ComM Ch0 (CanNm, Tx=0x511=1297) to driver controller 1,
    // and ComM Ch1 (OsekNm, Base=0x400, Tx=0x401=1025) to driver controller 0.
    let (trace, _) = run(
        &binary,
        &scratch.0.join("dual-bus-nm"),
        "HostBatchV3",
        &[
            (0, ""),
            // Phase 1: Request Ch0 (CanNm) FULL while Ch1 (OsekNm) stays NO.
            (1, "COMM 0 FULL\n"),
            (25, ""),
            // Phase 2: Release Ch0 (CanNm) and remotely wake Ch1 (OsekNm) with peer 0x02 frame on driver 0!
            (26, "COMM 0 NO\nRX 0 STANDARD 0 1026 8 0201ffffffffffff\n"),
            (32, "COMM 1 FULL\n"),
            (75, ""),
            // Phase 3: Re-request Ch0 FULL, then inject Bus-Off on driver 0 (Ch1 OsekNm) ONLY!
            (76, "COMM 0 FULL\n"),
            (95, ""),
            (96, "MODE 0 BUS_OFF_HOLD\n"),
            (115, ""),
            (116, "MODE 0 BUS_OFF_CLEAR\n"),
            (165, ""),
        ],
        None,
    );
    assert!(!trace.contains("COMMIT_ERROR"), "{trace}");
    let ch0_driver = state(&trace, 0, 0, "controller");
    let ch1_driver = state(&trace, 0, 1, "controller");
    assert_eq!(ch0_driver, 1, "{trace}");
    assert_eq!(ch1_driver, 0, "{trace}");

    // Phase 1: Ch0 CanNm active, Ch1 OsekNm silent in BUS_SLEEP.
    assert_eq!(
        state(&trace, 25, 0, "cannm"),
        4,
        "Ch0 CanNm must be active:\n{trace}"
    );
    assert_eq!(
        state(&trace, 25, 1, "cannm"),
        1,
        "Ch1 OsekNm must stay BUS_SLEEP:\n{trace}"
    );

    // Phase 2: Ch0 CanNm sleeps cleanly while Ch1 OsekNm runs active Ring/Alive!
    assert_eq!(
        state(&trace, 75, 0, "cannm"),
        1,
        "Ch0 CanNm must sleep cleanly:\n{trace}"
    );
    assert_eq!(
        state(&trace, 75, 0, "comm_mode"),
        0,
        "Ch0 ComM must be NO_COM:\n{trace}"
    );
    assert_eq!(
        state(&trace, 75, 1, "cannm"),
        4,
        "Ch1 OsekNm must be active:\n{trace}"
    );
    assert_eq!(
        state(&trace, 75, 1, "comm_mode"),
        2,
        "Ch1 ComM must be FULL_COM:\n{trace}"
    );
    assert!(
        trace.lines().any(|l| {
            l.starts_with("OUT ")
                && l.contains(&format!(" channel={ch0_driver} "))
                && l.contains(" id=1297 ")
        }),
        "expected CanNm Tx on Ch0 (controller {ch0_driver}):\n{trace}"
    );
    assert!(
        trace.lines().any(|l| {
            l.starts_with("OUT ")
                && l.contains(&format!(" channel={ch1_driver} "))
                && l.contains(" id=1025 ")
        }),
        "expected OsekNm Tx on Ch1 (controller {ch1_driver}):\n{trace}"
    );

    // Phase 3: Bus-Off on Ch1 affects ONLY Ch1; Ch0 stays undisturbed in FULL_COM!
    assert_eq!(
        state(&trace, 115, 0, "comm_mode"),
        2,
        "Ch0 must remain undisturbed during Ch1 Bus-Off:\n{trace}"
    );
    assert_eq!(
        state(&trace, 115, 0, "bor_count"),
        0,
        "Ch0 must have zero Bus-Off count:\n{trace}"
    );
    assert!(
        state(&trace, 115, 1, "bor_count") > 0,
        "Ch1 must record Bus-Off:\n{trace}"
    );
    assert_eq!(
        state(&trace, 165, 1, "comm_mode"),
        2,
        "Ch1 must recover to FULL_COM:\n{trace}"
    );
    assert_eq!(
        state(&trace, 165, 1, "bor_count"),
        0,
        "Ch1 BOR count must clear after recovery:\n{trace}"
    );
}
