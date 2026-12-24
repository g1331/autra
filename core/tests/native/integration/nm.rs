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
Ingress_CODE void Ingress_Periodic(void)
{
    uint8 status;
    if (Dem_GetEventUdsStatus(1u, &status) != E_OK) {
        abort();
    }
    (void)fprintf(stderr, "nm-dtc=%02x\n", (unsigned)status);
}

Ingress_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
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
    let plan = build(&crate::support::nm::cansm_services(false)).unwrap();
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
        .find("static RTE_Ecu_CODE Std_ReturnType\nEcu_StartCommunication(void)")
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
