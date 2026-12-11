//! Host batch protocol and timing of a generated single-component project.
//!
//! Independent CAN/UDS protocol, timing and HostBatch expectations replayed
//! on the mainline single-SWC project (`Ingress.c` reference application).
//!
//! The byte vectors come from `fixtures/oracles/protocol.json`, whose
//! settings are bound to the mainline ECUC before use. Two mainline facts
//! shape the replay and are not taken from generated output:
//! - CanTp and Dcm handle received frames in their 1 ms main functions. A
//!   HostBatch batch at a new epoch is injected before that epoch's tick; a
//!   batch at an epoch that already ticked (including StartOS epoch 0) does
//!   not rerun periodic work (docs/architecture/runtime.md, batch protocol). Every
//!   diagnostic input therefore gets its own tick.
//! - `Ingress_Periodic` commits the received value on `E_OK` and on the
//!   overlaid `RTE_E_MAX_AGE_EXCEEDED` (SWS_Rte_02703; `ComRxDataTimeoutAction`
//!   is NONE, so the last value is kept) and writes it to 0x321. Before the
//!   first reception (`RTE_E_NEVER_RECEIVED`, SWS_Rte_07643) nothing is
//!   committed and Com sends the init value 0. The DID returns the committed
//!   value big-endian. Unlike EchoApplication nothing expires after 30 ms.
use super::*;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

#[cfg(target_os = "linux")]
mod capture;
#[cfg(target_os = "linux")]
mod sampler;
#[cfg(target_os = "linux")]
mod scheduling;

const REQUEST: u64 = 1792;

const RESPONSE: u64 = 1800;

const RECEIVE: u64 = 800;

const TRANSMIT: u64 = 801;

const READ: &str = "0322123400000000";

struct Built {
    scratch: super::Scratch,
    project: PathBuf,
    binary: PathBuf,
}

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
}

fn require_success(output: &std::process::Output) {
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

fn build(mode: &str, control: Option<&Path>, built: &super::Scratch, project: &Path) -> PathBuf {
    let output = built.0.join(format!("{mode}-build"));
    require_success(&super::tooling::run_public_command(
        &mut super::tooling::ecu_fixture_build_command(project, &output, mode, control),
        &built.0,
        &format!("{mode}-build"),
        Duration::from_secs(180),
    ));
    output
}

fn host_batch_project() -> Built {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch-build"));
    Built {
        scratch,
        project,
        binary,
    }
}

#[test]
fn generated_host_batch_keeps_configured_channels_isolated() {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    // The 17-channel case also exercises the PduR and LSduR tables above 32 Rx routes.
    for (count, shared_tx) in [
        (2, false),
        (2, true),
        (3, false),
        (4, false),
        (6, false),
        (17, false),
    ] {
        let scratch = super::Scratch::new();
        let mut sources = if shared_tx {
            crate::support::multichannel::shared_tx_diagnostic_sources()
        } else if count == 2 {
            crate::support::multichannel::multichannel_diagnostic_sources()
        } else {
            crate::support::multichannel::multichannel_sources(count)
        };
        let plan = if count == 2 && !shared_tx {
            use super::mainline::{named, parameter, xml_edit};
            use autosar_config_core::integration::{ConnectionEdit, IntegrationEdit};
            parameter(&mut sources, "DiagResponse1Pdu", "PduLength", "16");
            for (tag, owner) in [
                ("CAN-FRAME", "DiagResponse1Frame"),
                ("N-PDU", "DiagResponse1Pdu"),
            ] {
                xml_edit(
                    &mut sources,
                    "extract.arxml",
                    |node| named(node, tag, owner),
                    |xml| xml.replace(">12<", ">16<"),
                );
            }
            let root = scratch.0.join("transport");
            let mut workspace = super::mainline::live_pipeline_workspace(&root, &sources);
            let report = workspace.inspect_integration();
            let binding = report
                .connections
                .iter()
                .find(|item| item.definition == "wireLength" && item.current == "16")
                .unwrap();
            workspace
                .edit_integration(IntegrationEdit {
                    connections: vec![ConnectionEdit {
                        object: binding.object.clone(),
                        definition: binding.definition.clone(),
                        target: "12".into(),
                    }],
                    ..Default::default()
                })
                .unwrap();
            workspace.save().unwrap();
            autosar_config_core::Workspace::open_project_manifest(
                &root.join("workbench-project.json"),
                &root.join("cache"),
            )
            .unwrap()
            .saved_integration_plan()
            .unwrap()
        } else if count == 3 {
            use autosar_config_core::integration::{ConnectionEdit, IntegrationEdit};
            let first = "/Configuration/Can/Config/Controller";
            let second = "/Configuration/Can/Config/Controller1";
            super::mainline::xml_edit(
                &mut sources,
                "ecuc.arxml",
                |node| node.has_tag_name("AUTOSAR"),
                |xml| {
                    xml.replace(&format!("{first}<"), "/swap<")
                        .replace(&format!("{second}<"), &format!("{first}<"))
                        .replace("/swap<", &format!("{second}<"))
                },
            );
            let root = scratch.0.join("controllers");
            let mut workspace = super::mainline::live_pipeline_workspace(&root, &sources);
            let report = workspace.inspect_integration();
            let connections: Vec<_> = report
                .connections
                .iter()
                .filter(|item| {
                    item.definition.ends_with("/CanControllerRef")
                        || item.definition.ends_with("/CanIfCtrlCanCtrlRef")
                })
                .filter_map(|item| {
                    let target = if item.current == first {
                        second
                    } else if item.current == second {
                        first
                    } else {
                        return None;
                    };
                    Some(ConnectionEdit {
                        object: item.object.clone(),
                        definition: item.definition.clone(),
                        target: target.into(),
                    })
                })
                .collect();
            assert_eq!(connections.len(), 6, "{:?}", report.diagnostics);
            workspace
                .edit_integration(IntegrationEdit {
                    connections,
                    ..Default::default()
                })
                .unwrap();
            workspace.save().unwrap();
            autosar_config_core::Workspace::open_project_manifest(
                &root.join("workbench-project.json"),
                &root.join("cache"),
            )
            .unwrap()
            .saved_integration_plan()
            .unwrap()
        } else {
            super::mainline::build(&sources)
                .unwrap_or_else(|issues| panic!("{count} channels: {issues:#?}"))
        };
        let fixture = fs::read_to_string(
            root().join("core/tests/fixtures/component-pipeline/applications/Ingress.c"),
        )
        .unwrap();
        let application = scratch.0.join("Ingress.c");
        let echo = (0..count)
            .map(|index| {
                let suffix = if index == 0 { String::new() } else { index.to_string() };
                let commit = if index == 0 { "        ingress_committed = value;\n" } else { "" };
                format!(
                    "    if ((Rte_Read_RxValue{suffix}_Value(&standard) == E_OK) &&\n        (Rte_Read_RxExtended{suffix}_Value(&extended) == E_OK)) {{\n        const uint32 value = standard | (extended << 8u);\n{commit}        (void)Rte_Write_TxValue{suffix}_Value(value);\n    }}\n",
                )
            })
            .collect::<String>();
        let (before, periodic) = fixture
            .split_once("    (void)Ingress_RecordActor();\n")
            .unwrap();
        let (_, after) = periodic.split_once("\n}\n/* MR12 RULE 8.7").unwrap();
        fs::write(
            &application,
            format!("{before}    (void)Ingress_RecordActor();\n    uint32 standard = 0u;\n    uint32 extended = 0u;\n{echo}}}\n/* MR12 RULE 8.7{after}"),
        )
        .unwrap();
        let project = scratch.0.join("project");
        prepare_ecu_project_with_applications(
            &plan,
            super::tooling::native_target(),
            &[ApplicationSource {
                component_instance: "/Application/Pipeline/IngressInstance".into(),
                path: application,
            }],
        )
        .unwrap_or_else(|issues| panic!("{count} channels: {issues:#?}"))
        .generate(&project)
        .unwrap();
        let metadata: Value = serde_json::from_slice(
            &fs::read(project.join("meta/verification-inputs.json")).unwrap(),
        )
        .unwrap();
        let endpoints = metadata["configuredEndpoints"].as_object().unwrap();
        let diagnostic_endpoints = if shared_tx {
            3
        } else if count == 2 {
            4
        } else {
            2
        };
        assert_eq!(endpoints.len(), 3 * count + diagnostic_endpoints);
        for channel in 0..count {
            assert!(metadata["channels"][channel.to_string()].as_str().is_some());
            let matching = endpoints
                .values()
                .filter(|endpoint| {
                    endpoint["channel"] == channel
                        && endpoint["direction"] == "RX"
                        && endpoint["id"] == RECEIVE
                })
                .collect::<Vec<_>>();
            assert_eq!(matching.len(), 2);
            assert_ne!(matching[0]["format"], matching[1]["format"]);
        }
        let binary =
            super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch-build"));
        if shared_tx {
            let script = b"BEGIN 1\nRX 1 STANDARD 1 1792 8 023e00cccccccccc\nCOMMIT\nBEGIN 2\nRX 1 STANDARD 1 1793 8 023e00cccccccccc\nCOMMIT\n";
            let observed = run(&binary, &scratch.0.join("shared-diagnostic"), script);
            let responses = observed
                .lines()
                .filter(|line| line.starts_with("OUT "))
                .map(|line| {
                    (
                        field(line, "epoch="),
                        field(line, "pdu="),
                        field(line, "channel="),
                        field(line, "id="),
                        field(line, "data="),
                    )
                })
                .collect::<Vec<_>>();
            assert_eq!(
                responses,
                [
                    ("1", "1", "1", "1800", "027e00cccccccccc"),
                    ("2", "1", "1", "1800", "027e00cccccccccc"),
                ],
                "{observed}"
            );
            continue;
        }
        if count == 2 {
            fd_diagnostic_isolation(&binary, &scratch.0);
        }
        let fd = u8::from(count == 2);
        let diagnostic = count - 1;
        let mut script = String::new();
        let mut expected = Vec::new();
        for (step, mode) in [
            None,
            Some("STOPPED"),
            Some("STARTED"),
            Some("OFFLINE"),
            Some("STARTED"),
            Some("BUS_OFF"),
            Some("STARTED"),
        ]
        .into_iter()
        .enumerate()
        {
            let epoch = 10 * (step + 1);
            script.push_str(&format!("BEGIN {epoch}\n"));
            if let Some(mode) = mode {
                script.push_str(&format!("MODE 0 {mode}\n"));
            }
            for channel in 0..count {
                if channel == 0 && step % 2 != 0 {
                    continue;
                }
                let example = (step * 16) + channel + 1;
                let companion = channel + 16;
                script.push_str(&format!(
                    "RX {channel} STANDARD 0 {RECEIVE} 4 {example:02x}000000\n"
                ));
                script.push_str(&format!(
                    "RX {channel} EXTENDED 0 {RECEIVE} 4 {companion:02x}000000\n"
                ));
                let data = format!("{example:02x}{companion:02x}0000");
                expected.push((epoch, channel, "STANDARD".to_owned(), TRANSMIT, data));
            }
            if step % 2 != 0 {
                script.push_str(&format!(
                    "RX {diagnostic} STANDARD {fd} {REQUEST} 8 {READ}\n"
                ));
                let primary = (step * 16) + diagnostic + 1;
                let companion = diagnostic + 16;
                expected.push((
                    epoch,
                    diagnostic,
                    "STANDARD".into(),
                    RESPONSE,
                    format!("076212340000{companion:02x}{primary:02x}"),
                ));
            }
            script.push_str("COMMIT\n");
        }
        script.push_str(&format!(
            "BEGIN 71\nRX {diagnostic} STANDARD {fd} {REQUEST} 8 {READ}\nCOMMIT\n",
        ));
        let did_data = format!("076212340000{:02x}{:02x}", 16 + diagnostic, 97 + diagnostic);
        expected.push((71, diagnostic, "STANDARD".into(), RESPONSE, did_data));
        let observed = run(&binary, &scratch.0.join("multichannel"), script.as_bytes());
        let mut frames = observed
            .lines()
            .filter(|line| line.starts_with("OUT "))
            .map(|line| {
                (
                    field(line, "epoch=").parse().unwrap(),
                    field(line, "channel=").parse().unwrap(),
                    field(line, "format=").to_owned(),
                    field(line, "id=").parse().unwrap(),
                    field(line, "data=").to_owned(),
                )
            })
            .collect::<Vec<_>>();
        frames.sort();
        expected.sort();
        assert_eq!(frames, expected, "{count} channels: {observed}");
        assert_eq!(
            observed
                .lines()
                .filter(|line| line.starts_with("COMMIT_OK"))
                .count(),
            8,
            "{observed}"
        );
    }
}

/// Verifies: SWS_CANIF_00281
/// Verifies: SWS_Can_00423
// R24-11 FD wire vectors through the generated Can → CanIf → LSduR → CanTp → Dcm
// path. The two controllers expose the same numeric CAN IDs, with distinct handles.
fn fd_diagnostic_isolation(binary: &Path, scratch: &Path) {
    let script = format!(
        concat!(
            "BEGIN 1\nRX 0 STANDARD 1 {request} 8 1009221234123412\nCOMMIT\n",
            "BEGIN 2\nRX 1 STANDARD 1 {request} 8 21341234cccccccc\nCOMMIT\n",
            "BEGIN 3\nRX 0 STANDARD 1 {request} 8 21341234cccccccc\nCOMMIT\n",
            "BEGIN 4\nRX 0 STANDARD 1 {request} 8 052212341234cccc\nCOMMIT\n",
            "BEGIN 5\nRX 1 STANDARD 1 {request} 8 300000cccccccccc\nCOMMIT\n",
            "BEGIN 6\nRX 0 STANDARD 1 {request} 8 300000cccccccccc\nCOMMIT\n",
            "BEGIN 7\nRX 1 STANDARD 1 {request} 8 052212341234cccc\nCOMMIT\n",
            "BEGIN 8\nRX 1 STANDARD 1 {request} 12 0009221234123412341234cc\nCOMMIT\n"
        ),
        request = REQUEST
    );
    let observed = run(binary, &scratch.join("fd-diagnostic"), script.as_bytes());
    let frames = observed
        .lines()
        .filter(|line| line.starts_with("OUT ") && field(line, "id=") == RESPONSE.to_string())
        .map(|line| {
            (
                field(line, "epoch="),
                field(line, "channel="),
                field(line, "fd="),
                field(line, "length="),
                field(line, "data="),
            )
        })
        .collect::<Vec<_>>();
    // B0 in HostBatch is driver 0 (the second physical channel), with TX_DL 12.
    assert_eq!(
        frames,
        [
            ("1", "0", "1", "8", "300000cccccccccc"),
            ("3", "0", "1", "8", "037f2213cccccccc"),
            ("4", "0", "1", "12", "100d62123400000000123400"),
            ("6", "0", "1", "8", "21000000cccccccc"),
            ("7", "1", "1", "16", "000d62123400000000123400000000cc"),
            ("8", "1", "1", "8", "037f2213cccccccc"),
        ],
        "{observed}"
    );
}

#[test]
fn host_batch_mixed_can_preserves_width_and_exact_id_on_one_channel() {
    let scratch = super::Scratch::new();
    let plan =
        super::build(&super::mixed_can_sources()).unwrap_or_else(|issues| panic!("{issues:?}"));
    let (project, _) =
        super::single_component_project_from(&scratch.0, super::tooling::native_target(), &plan);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch-build"));
    let text = run(
        &binary,
        &scratch.0.join("mixed"),
        b"BEGIN 10\nRX 0 STANDARD 0 2047 4 78563412\nRX 0 EXTENDED 0 2047 8 0322123400000000\nCOMMIT\n\
          BEGIN 20\nRX 0 EXTENDED 0 801 4 ffffffff\nRX 0 EXTENDED 0 536870910 4 ffffffff\nCOMMIT\n\
          BEGIN 30\nRX 0 STANDARD 0 2047 4 aaaaaaaa\nRX 0 EXTENDED 1 2047 8 0322123400000000\nCOMMIT\n\
          BEGIN 30\nCOMMIT\n",
    );
    let outputs: Vec<_> = text
        .lines()
        .filter(|line| line.starts_with("OUT "))
        .map(|line| {
            (
                field(line, "epoch="),
                field(line, "pdu="),
                field(line, "channel="),
                field(line, "format="),
                field(line, "fd="),
                field(line, "id="),
                field(line, "length="),
                field(line, "data="),
            )
        })
        .collect();
    assert_eq!(
        outputs,
        [
            ("10", "0", "0", "STANDARD", "0", "801", "4", "78563412"),
            (
                "10",
                "1",
                "0",
                "EXTENDED",
                "0",
                "536870911",
                "8",
                "0762123412345678"
            ),
            ("20", "0", "0", "STANDARD", "0", "801", "4", "78563412"),
            ("30", "0", "0", "STANDARD", "0", "801", "4", "78563412"),
        ]
    );
    assert_eq!(text.matches("REJECT ").count(), 1, "{text}");
    assert!(text.contains("COMMIT_OK batch=3 epoch=30 "), "{text}");
}

#[test]
fn host_batch_fd_is_verified_by_the_moved_packages_own_tool() {
    verify_moved_fd_package(true);
    verify_moved_fd_package(false);
}

fn verify_moved_fd_package(brs: bool) {
    let scratch = super::Scratch::new();
    let mut sources = super::fd_can_sources();
    super::mainline::parameter(
        &mut sources,
        "Fd",
        "CanControllerTxBitRateSwitch",
        if brs { "true" } else { "false" },
    );
    let plan = if brs {
        super::build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"))
    } else {
        use autosar_config_core::integration::{IntegrationEdit, SignalSetting};
        super::mainline::parameter(
            &mut sources,
            "TxValue",
            "CanIfTxPduCanIdType",
            "EXTENDED_CAN",
        );
        super::mainline::xml_edit(
            &mut sources,
            "extract.arxml",
            |node| super::mainline::named(node, "CAN-FRAME-TRIGGERING", "TxValueTrigger"),
            |xml| xml.replace("<CAN-FD-FRAME-SUPPORT>true", "<CAN-FD-FRAME-SUPPORT>false"),
        );
        let mut workspace =
            super::mainline::live_pipeline_workspace(&scratch.0.join("live"), &sources);
        let tx = workspace
            .inspect_integration()
            .description
            .unwrap()
            .signals
            .into_iter()
            .find(|s| !s.receive)
            .unwrap();
        workspace
            .edit_integration(IntegrationEdit {
                signal_settings: [(tx.port.clone(), vec![SignalSetting::Fd(true)])].into(),
                can_ids: [(tx.port, 0x1234567)].into(),
                application_period_ms: Some(250),
                ..IntegrationEdit::default()
            })
            .unwrap();
        let save = workspace.preview_integration_save().unwrap();
        workspace
            .save_integration_previewed(&save.revision)
            .unwrap();
        autosar_config_core::Workspace::open_project_manifest(
            &scratch.0.join("live/workbench-project.json"),
            &scratch.0.join("cache"),
        )
        .unwrap()
        .saved_integration_plan()
        .unwrap()
    };
    let (project, _) =
        super::single_component_project_from(&scratch.0, super::tooling::native_target(), &plan);
    let moved = scratch.0.join("receiver");
    fs::create_dir(&moved).unwrap();
    let package = moved.join("package");
    fs::rename(project, &package).unwrap();
    let before = super::packages::payload(&package);
    let build = moved.join("verify");
    for mode in ["probe", "host-batch"] {
        require_success(&super::tooling::run_public_command(
            &mut super::tooling::ecu_production_build_command(&package, &build, mode, None),
            &moved,
            &format!("fd-build-{mode}"),
            Duration::from_secs(180),
        ));
    }
    let ticks = if brs { "20" } else { "250" };
    let probe = super::tooling::run_public_command(
        Command::new(super::tooling::native_binary(&build, "ecu_probe")).args(["--ticks", ticks]),
        &moved,
        "fd-probe",
        Duration::from_secs(60),
    );
    require_success(&probe);
    let evidence = String::from_utf8_lossy(&probe.stdout);
    let rate = if brs { 2_000_500 } else { 500_000 };
    assert!(
        evidence.contains(&format!("brs={} data_bitrate={rate}", u8::from(brs))),
        "{evidence}"
    );
    assert_eq!(super::packages::payload(&package), before);
    if !brs {
        assert!(evidence.contains("ecu_probe completed=250"), "{evidence}");
        return;
    }
    let binary = super::tooling::native_binary(&build, "ecu_host_batch");
    let payload = format!("78563412{}", "a5".repeat(60));
    let input = format!(
        "BEGIN 10\nRX 0 STANDARD 1 800 64 {payload}\nCOMMIT\nBEGIN 20\nRX 0 STANDARD 1 800 4 2a000000\nRX 0 STANDARD 1 800 3 2a0000\nCOMMIT\nBEGIN 20\nRX 800 4 2a000000\nCOMMIT\nBEGIN 20\nCOMMIT\n"
    );
    let text = run(&binary, &moved.join("wire"), input.as_bytes());
    assert_eq!(
        text.lines()
            .filter(|line| line.starts_with("REJECT "))
            .map(|line| field(line, "epoch="))
            .collect::<Vec<_>>(),
        ["10", "10", "10"],
        "{text}"
    );
    assert_eq!(
        text.lines()
            .filter(|line| line.starts_with("OUT "))
            .map(|line| (
                field(line, "epoch="),
                field(line, "format="),
                field(line, "fd="),
                field(line, "id="),
                field(line, "length="),
                field(line, "data=")
            ))
            .collect::<Vec<_>>(),
        [
            ("10", "EXTENDED", "1", "801", "4", "78563412"),
            ("20", "EXTENDED", "1", "801", "4", "78563412"),
        ],
        "{text}"
    );
}

pub(super) fn run(binary: &Path, directory: &Path, script: &[u8]) -> String {
    fs::create_dir_all(directory).unwrap();
    let script = [b"PROTOCOL HostBatchV2\n".as_slice(), script].concat();
    fs::write(directory.join("stdin"), &script).unwrap();
    let mut child = Command::new(binary)
        .stdin(Stdio::piped())
        .stdout(fs::File::create(directory.join("stdout")).unwrap())
        .stderr(fs::File::create(directory.join("stderr")).unwrap())
        .spawn()
        .unwrap();
    #[cfg(target_os = "linux")]
    let mut _scheduling = scheduling::Scheduling::start(
        child.id(),
        directory,
        binary.with_extension("capture").is_file().then_some(binary),
    );
    child.stdin.take().unwrap().write_all(&script).unwrap();
    let started = std::time::Instant::now();
    while child.try_wait().unwrap().is_none() {
        let exceeded = started.elapsed() > Duration::from_secs(30);
        #[cfg(target_os = "linux")]
        if _scheduling.failure_started() || (exceeded && _scheduling.stopped_failure(child.id())) {
            // Execution has already failed; the bounded postmortem owns the stopped child.
            _scheduling.complete_failure(child.id(), binary, directory);
            if child.try_wait().unwrap().is_none() {
                child.kill().unwrap();
            }
            break;
        }
        if exceeded {
            child.kill().unwrap();
            child.wait().unwrap();
            panic!("HostBatch exceeded its watchdog: {}", directory.display());
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let status = child.wait().unwrap();
    let text = fs::read_to_string(directory.join("stdout")).unwrap();
    let errors = fs::read_to_string(directory.join("stderr")).unwrap();
    assert!(status.success(), "{}\n{text}{errors}", directory.display());
    assert!(
        text.starts_with("READY HostBatchV2\nPROTOCOL_OK HostBatchV2\n"),
        "{text}"
    );
    assert!(
        text.contains("lifecycle=Closed state=Ready reason=0"),
        "{text}"
    );
    let mut previous = 0;
    for line in text
        .lines()
        .filter(|line| line.starts_with("OUT ") || line.starts_with("COMMIT_"))
    {
        let sequence = field(line, "sequence=").parse::<u64>().unwrap();
        assert!(sequence > previous, "nonmonotonic identity: {text}");
        previous = sequence;
    }
    text
}

fn field<'a>(line: &'a str, key: &str) -> &'a str {
    line.split_whitespace()
        .find_map(|part| part.strip_prefix(key))
        .unwrap_or_else(|| panic!("missing {key}: {line}"))
}

/// A real batch published after NOFUNC must precede its delivered tick's cycle.
#[test]
fn host_batch_input_precedes_tick_across_empty_drain_window() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    assert_eq!(
        fs::read(project.join("integration/src/Ecu_Target.c")).unwrap(),
        fs::read(root().join("runtime/ecu/src/Ecu_Target.c")).unwrap()
    );
    let before = super::packages::package_tree(&project);
    let control = scratch.0.join("input-tick-window.c");
    fs::write(
        &control,
        format!(
            "{}\n{}",
            fs::read_to_string(project.join("integration/src/ecu_host_batch.c")).unwrap(),
            fs::read_to_string(root().join("core/tests/fixtures/host-batch/input_tick_window.c"))
                .unwrap()
        ),
    )
    .unwrap();
    let output = scratch.0.join("window-build");
    let kinds = std::env::var_os("AUTOSAR_SANITIZE").unwrap_or_default();
    let mut command = super::tooling::ecu_sanitizer_build_command(
        &project,
        &output,
        "probe",
        Some(&control),
        &kinds,
    );
    command.args([
        "-Wl,--wrap=Os_TargetTakeInput",
        "-Wl,--wrap=Os_TargetPostInput",
        "-Wl,--wrap=vApplicationTickHook",
    ]);
    require_success(&super::tooling::run_public_command(
        &mut command,
        &scratch.0,
        "window-build",
        Duration::from_secs(180),
    ));
    let text = run(
        &super::tooling::native_binary(&output, "ecu_probe"),
        &scratch.0.join("window"),
        script(&[
            (1, &[(REQUEST, "0227010000000000")]),
            (2, &[(REQUEST, READ)]),
            (10, &[(RECEIVE, "78563412")]),
            (10, &[(RECEIVE, "44332211")]),
            (20, &[]),
        ])
        .as_bytes(),
    );
    assert!(
        text.contains("WINDOW input=published tick=delivered\n"),
        "{text}"
    );
    assert_eq!(
        frames(&text, RESPONSE),
        owned(&[(1, "037F271100000000"), (2, "0762123400000000")]),
        "{text}"
    );
    assert_eq!(
        frames(&text, TRANSMIT),
        owned(&[(10, "78563412"), (20, "44332211")]),
        "same-epoch batch reran periodic work: {text}"
    );
    assert_eq!(text.matches("COMMIT_OK ").count(), 5, "{text}");
    assert!(!text.contains("COMMIT_ERROR "), "{text}");
    for line in text.lines().filter(|line| line.starts_with("COMMIT_OK ")) {
        assert!(
            line.ends_with(
                "status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0"
            ),
            "{text}"
        );
    }
    for at in [1, 2] {
        let sent = text.find(&format!("OUT epoch={at} ")).unwrap();
        let committed = text
            .lines()
            .find(|line| line.starts_with(&format!("COMMIT_OK batch={at} ")))
            .unwrap();
        assert!(
            sent < text.find(committed).unwrap(),
            "undrained receipt: {text}"
        );
    }
    assert_eq!(
        fs::read(scratch.0.join("window/stderr")).unwrap(),
        b"COM_TX_REJECT_END count=0\n",
        "{text}"
    );
    assert!(text.contains("trace_dropped=0"), "{text}");
    assert!(
        text.contains("input_closed=1 tick_closed=1 time_signal_failed=0"),
        "{text}"
    );
    assert_eq!(super::packages::package_tree(&project), before);
}

fn frames(text: &str, id: u64) -> Vec<(u64, String)> {
    text.lines()
        .filter(|line| line.starts_with("OUT "))
        .filter(|line| field(line, "id=").parse::<u64>().unwrap() == id)
        .map(|line| {
            (
                field(line, "epoch=").parse().unwrap(),
                field(line, "data=").to_ascii_uppercase(),
            )
        })
        .collect()
}

fn owned(frames: &[(u64, &str)]) -> Vec<(u64, String)> {
    frames
        .iter()
        .map(|(at, data)| (*at, (*data).to_owned()))
        .collect()
}

/// 0x321 at every 10 ms application period: the last 0x320 value received
/// at or before that tick, or the init value before any reception.
fn periodic(receives: &[(u64, String)], end: u64) -> Vec<(u64, String)> {
    (1..=end / 10)
        .map(|index| {
            let at = index * 10;
            let data = receives
                .iter()
                .rev()
                .find(|(received, _)| *received <= at)
                .map_or("00000000", |(_, data)| data.as_str());
            (at, data.to_owned())
        })
        .collect()
}

fn script(batches: &[(u64, &[(u64, &str)])]) -> String {
    let mut text = String::new();
    for (at, rx) in batches {
        text.push_str(&format!("BEGIN {at}\n"));
        for (id, data) in *rx {
            text.push_str(&format!(
                "RX 0 STANDARD 0 {id} {} {}\n",
                data.len() / 2,
                data.to_ascii_lowercase()
            ));
        }
        text.push_str("COMMIT\n");
    }
    text
}

fn check_s3(binary: &Path, directory: &Path, oracle: &Value, case: &Value) {
    // Session confirmation at tick 1 shifts the immutable S3 timeline by one tick.
    let s3 = oracle["settings"]["s3_ms"].as_u64().unwrap();
    let mut text = script(&[(1, &[(REQUEST, "0210030000000000")])]);
    let mut last = 1;
    for at in case["input_epochs"].as_array().unwrap() {
        last = at.as_u64().unwrap() + 1;
        text.push_str(&format!("BEGIN {last}\nCOMMIT\n"));
    }
    let query = (1 + s3).max(last + 1);
    text.push_str(&script(&[(query, &[(REQUEST, "0322F18600000000")])]));
    let output = run(binary, directory, text.as_bytes());
    assert_eq!(
        frames(&output, RESPONSE),
        vec![
            (1, "065003003201F400".to_owned()),
            (query, case["expected_can"].as_str().unwrap().to_owned())
        ],
        "{}: {output}",
        case["id"]
    );
    assert!(
        !output.contains("REJECT ") && !output.contains("COMMIT_ERROR "),
        "{}: {output}",
        case["id"]
    );
    assert_eq!(frames(&output, TRANSMIT), periodic(&[], query));
}

/// Output publication after an empty check must wake the producer without a timer poll.
#[cfg(target_os = "linux")]
#[test]
fn s3_output_publication_wakes_armed_native_event_wait() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let extra =
        fs::read_to_string(root().join("core/tests/fixtures/host-batch/linux_event_wakeup.c"))
            .unwrap();
    let control = capture::control(&project, &scratch.0, &extra);
    let output = scratch.0.join("event-build");
    let kinds = std::env::var_os("AUTOSAR_SANITIZE").unwrap_or_default();
    let mut command = super::tooling::ecu_sanitizer_build_command(
        &project,
        &output,
        "probe",
        Some(&control),
        &kinds,
    );
    command.args([
        "-Wl,--wrap=Os_TargetWaitTick",
        "-Wl,--wrap=Os_TargetNotifyNative",
        "-Wl,--wrap=poll",
        "-Wl,--wrap=__poll_chk",
    ]);
    capture::configure(&mut command);
    require_success(&super::tooling::run_public_command(
        &mut command,
        &scratch.0,
        "event-build",
        Duration::from_secs(180),
    ));
    let binary = super::tooling::native_binary(&output, "ecu_probe");
    capture::mark(&binary);
    let oracle: Value = serde_json::from_slice(
        &fs::read(root().join("core/tests/fixtures/oracles/protocol.json")).unwrap(),
    )
    .unwrap();
    bind_oracle_settings();
    for case in oracle["timing_cases"].as_array().unwrap() {
        let name = case["id"].as_str().unwrap();
        if matches!(name, "s3-expired" | "s3-input-at-boundary") {
            let scene = scratch.0.join(name);
            check_s3(&binary, &scene, &oracle, case);
            assert!(
                fs::read_to_string(scene.join("stderr"))
                    .unwrap()
                    .contains("EVENT_WAKE waiter=armed publication=released\n")
            );
        }
    }
}

fn bind_oracle_settings() {
    // The oracle settings must equal the ECUC actually built here.
    let ecuc = single_component_sources()
        .into_iter()
        .find(|source| source.logical_path() == "ecuc.arxml")
        .unwrap();
    protocol_oracles::validate(
        &protocol_oracles::load("protocol.json"),
        &protocol_oracles::load("os.json"),
        ecuc.bytes(),
    )
    .unwrap_or_else(|error| panic!("mainline ECUC: {error}"));
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_meets_independent_protocol_and_timing_vectors() {
    let oracle: Value = serde_json::from_slice(
        &fs::read(root().join("core/tests/fixtures/oracles/protocol.json")).unwrap(),
    )
    .unwrap();
    #[cfg(target_os = "linux")]
    let built = capture::project();
    #[cfg(not(target_os = "linux"))]
    let built = host_batch_project();
    bind_oracle_settings();
    let binary = &built.binary;
    let directory = |name: &str| built.scratch.0.join("cases").join(name);

    // Oracle DID bytes that encode EchoApplication's 30 ms expiry. Ingress
    // still holds 0x12345678 at 30 ms (module comment).
    let ingress_did = [("rx-expires-at-30", "0762123412345678")];
    let cases = oracle["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 11);
    for case in cases {
        let name = case["id"].as_str().unwrap();
        let mut batches: Vec<(u64, Vec<(u64, String)>)> = Vec::new();
        if case.get("precondition").is_some() {
            batches.push((0, vec![(RECEIVE, "78563412".to_owned())]));
            batches.push((10, Vec::new()));
        }
        let first = batches.len();
        for input in case["input"].as_array().unwrap() {
            let rx = input["rx"]
                .as_array()
                .unwrap()
                .iter()
                .map(|frame| {
                    (
                        frame["id"].as_u64().unwrap(),
                        frame["data"].as_str().unwrap().to_owned(),
                    )
                })
                .collect();
            batches.push((input["epoch"].as_u64().unwrap(), rx));
        }
        // Give each diagnostic batch its own tick; StartOS epoch 0 has none.
        let mut ticked = 0;
        let mut diagnostic: Vec<(u64, u64)> = Vec::new();
        let mut text = String::new();
        let mut receives = Vec::new();
        for (index, (at, rx)) in batches.iter().enumerate() {
            let has_request = rx.iter().any(|(id, _)| *id == REQUEST);
            let replay = if has_request {
                (*at).max(ticked + 1)
            } else {
                (*at).max(ticked)
            };
            ticked = replay;
            if has_request && index >= first {
                diagnostic.push((*at, replay));
            }
            text.push_str(&format!("BEGIN {replay}\n"));
            for (id, data) in rx {
                text.push_str(&format!(
                    "RX 0 STANDARD 0 {id} {} {}\n",
                    data.len() / 2,
                    data.to_ascii_lowercase()
                ));
                if *id == RECEIVE {
                    receives.push((replay, data.clone()));
                }
            }
            text.push_str("COMMIT\n");
        }
        let output = run(binary, &directory(name), text.as_bytes());
        assert!(
            !output.contains("REJECT ") && !output.contains("COMMIT_ERROR "),
            "{name}: {output}"
        );
        // The k-th expected response at an oracle epoch answers the k-th
        // diagnostic batch at that epoch.
        let mut used = std::collections::BTreeMap::<u64, usize>::new();
        let expected: Vec<_> = case["expected"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|frame| frame["id"] == RESPONSE)
            .map(|frame| {
                let at = frame["epoch"].as_u64().unwrap();
                let slot = used.entry(at).or_default();
                let replay = diagnostic
                    .iter()
                    .filter(|(oracle_at, _)| *oracle_at == at)
                    .nth(*slot)
                    .unwrap_or_else(|| panic!("{name}: no request for response at {at}"))
                    .1;
                *slot += 1;
                let data = ingress_did
                    .iter()
                    .find(|(case, _)| *case == name)
                    .map_or(frame["data"].as_str().unwrap(), |(_, data)| data);
                (replay, data.to_owned())
            })
            .collect();
        assert_eq!(frames(&output, RESPONSE), expected, "{name}: {output}");
        assert_eq!(
            frames(&output, TRANSMIT),
            periodic(&receives, ticked),
            "periodic {name}: {output}"
        );
    }

    // Timing cases: the oracle deadlines start at FF/FC confirmation (after
    // that tick's main functions) and an input at the deadline epoch is
    // handled before timeout processing.
    let seed: (u64, &[(u64, &str)]) = (0, &[(RECEIVE, "78563412")]);
    let tx: (u64, &[(u64, &str)]) = (10, &[(REQUEST, "0522123412340000")]);
    let rx: (u64, &[(u64, &str)]) = (10, &[(REQUEST, "1009221234123412")]);
    let read: &[(u64, &str)] = &[(REQUEST, READ)];
    let fc: &[(u64, &str)] = &[(REQUEST, "3000000000000000")];
    let cf: &[(u64, &str)] = &[(REQUEST, "2134123400000000")];
    let timing = oracle["timing_cases"].as_array().unwrap();
    assert_eq!(timing.len(), 6);
    for case in timing {
        let name = case["id"].as_str().unwrap();
        let (text, expected, timeout, seeded) = match name {
            "nbs-on-deadline" => (
                script(&[seed, tx, (210, fc)]),
                vec![(10, "100D621234123456"), (210, "2178123412345678")],
                false,
                true,
            ),
            // The late FC is ignored as unexpected; the recovery read uses
            // its own tick and returns Ingress's committed value.
            "nbs-late" => (
                script(&[seed, tx, (210, &[]), (211, fc), (212, read)]),
                vec![(10, "100D621234123456"), (212, "0762123412345678")],
                true,
                true,
            ),
            "ncr-on-deadline" => (
                script(&[rx, (210, cf)]),
                vec![(10, "3000000000000000"), (210, "037F221300000000")],
                false,
                false,
            ),
            "ncr-late" => (
                script(&[rx, (210, &[]), (211, cf), (212, read)]),
                vec![(10, "3000000000000000"), (212, "0762123400000000")],
                true,
                false,
            ),
            "s3-expired" | "s3-input-at-boundary" => {
                check_s3(binary, &directory(name), &oracle, case);
                continue;
            }
            _ => panic!("unimplemented immutable timing case: {name}"),
        };
        let output = run(binary, &directory(name), text.as_bytes());
        assert_eq!(
            frames(&output, RESPONSE),
            owned(&expected),
            "{name}: {output}"
        );
        assert!(!output.contains("REJECT "), "{name}: {output}");
        let errors: Vec<_> = output
            .lines()
            .filter(|line| line.starts_with("COMMIT_ERROR "))
            .collect();
        if timeout {
            // The CanTp timeout is reported on the batch reaching the deadline.
            assert_eq!(errors.len(), 1, "{name}: {output}");
            assert!(errors[0].contains(" epoch=210 "), "{name}: {output}");
            assert!(
                errors[0].contains("transport_status=10 transport_epoch=210 transport_count=1"),
                "{name}: {output}"
            );
        } else {
            assert!(errors.is_empty(), "{name}: {output}");
        }
        let end = text
            .lines()
            .filter_map(|line| line.strip_prefix("BEGIN "))
            .map(|at| at.parse::<u64>().unwrap())
            .max()
            .unwrap();
        let receives = if seeded {
            vec![(0, "78563412".to_owned())]
        } else {
            Vec::new()
        };
        // The first CF leaves when its FC is received, before Com's periodic frame of
        // the same tick needs the only Tx hardware object (CanHwObjectCount 1).
        assert_eq!(
            frames(&output, TRANSMIT),
            periodic(&receives, end),
            "periodic {name}: {output}"
        );
    }

    // Services not selected in the configuration are refused with NRC 0x11
    // (SWS_Dcm_00197); malformed session/TesterPresent requests with 0x13/0x12.
    // Each refusal is followed by a real selected read.
    for (name, request, response) in [
        (
            "write-unselected",
            "072E123411223344",
            Some("037F2E1100000000"),
        ),
        (
            "routine-unselected",
            "0431011234000000",
            Some("037F311100000000"),
        ),
        (
            "security-unselected",
            "0227010000000000",
            Some("037F271100000000"),
        ),
        (
            "dtc-read-unselected",
            "031902FF00000000",
            Some("037F191100000000"),
        ),
        (
            "dtc-clear-unselected",
            "0414FFFFFF000000",
            Some("037F141100000000"),
        ),
        (
            "dtc-setting-unselected",
            "0285020000000000",
            Some("037F851100000000"),
        ),
        (
            "unknown-service",
            "0199000000000000",
            Some("037F991100000000"),
        ),
        (
            "session-bad-length",
            "0110000000000000",
            Some("037F101300000000"),
        ),
        (
            "tester-bad-length",
            "013E000000000000",
            Some("037F3E1300000000"),
        ),
        (
            "tester-bad-subfunction",
            "023E010000000000",
            Some("037F3E1200000000"),
        ),
        (
            "tester-present",
            "023E000000000000",
            Some("027E000000000000"),
        ),
        ("tester-suppress", "023E800000000000", None),
    ] {
        let output = run(
            binary,
            &directory(name),
            script(&[(1, &[(REQUEST, request)]), (2, read)]).as_bytes(),
        );
        let mut expected = Vec::new();
        if let Some(response) = response {
            expected.push((1, response));
        }
        expected.push((2, "0762123400000000"));
        assert_eq!(
            frames(&output, RESPONSE),
            owned(&expected),
            "{name}: {output}"
        );
        assert_eq!(output.matches("COMMIT_OK ").count(), 2, "{name}: {output}");
    }

    // FC(OVFLW) and a reserved FlowStatus abort the transmission; the next
    // single-frame request is served (ISO 15765-2 FlowStatus).
    for (name, bad) in [
        ("flow-overflow", "3200000000000000"),
        ("flow-invalid-status", "3300000000000000"),
    ] {
        let output = run(
            binary,
            &directory(name),
            script(&[seed, tx, (11, &[(REQUEST, bad)]), (12, read)]).as_bytes(),
        );
        assert_eq!(
            frames(&output, RESPONSE),
            owned(&[(10, "100D621234123456"), (12, "0762123412345678")]),
            "{name}: {output}"
        );
    }
    // FC(WAIT) restarts N_Bs (SWS_CanTp_00315): a CTS after the original
    // 210 deadline but inside the restarted one still completes the read.
    let output = run(
        binary,
        &directory("flow-wait"),
        script(&[seed, tx, (100, &[(REQUEST, "3100000000000000")]), (250, fc)]).as_bytes(),
    );
    assert_eq!(
        frames(&output, RESPONSE),
        owned(&[(10, "100D621234123456"), (250, "2178123412345678")]),
        "{output}"
    );
    assert!(!output.contains("COMMIT_ERROR "), "{output}");
    // A reserved STmin (0xF0) is not an abort; the first CF follows the FC at once
    // (the 127 ms separation of later CFs is checked by the CanTp contract).
    let output = run(
        binary,
        &directory("flow-reserved-stmin"),
        script(&[seed, tx, (11, &[(REQUEST, "3000F00000000000")]), (200, &[])]).as_bytes(),
    );
    assert_eq!(
        frames(&output, RESPONSE),
        owned(&[(10, "100D621234123456"), (11, "2178123412345678")]),
        "{output}"
    );
    assert!(!output.contains("COMMIT_ERROR "), "{output}");
    // A wrong sequence number aborts the reception without a response.
    let output = run(
        binary,
        &directory("wrong-sequence"),
        script(&[rx, (11, &[(REQUEST, "2234123400000000")]), (12, read)]).as_bytes(),
    );
    assert_eq!(
        frames(&output, RESPONSE),
        owned(&[(10, "3000000000000000"), (12, "0762123400000000")]),
        "{output}"
    );
    // A batch crossing the N_Bs deadline reports that timeout, still serves
    // its own request, and the next batch is clean.
    let output = run(
        binary,
        &directory("timeout-prefix"),
        script(&[seed, tx, (250, read), (251, read)]).as_bytes(),
    );
    assert_eq!(
        frames(&output, RESPONSE),
        owned(&[
            (10, "100D621234123456"),
            (250, "0762123412345678"),
            (251, "0762123412345678")
        ]),
        "{output}"
    );
    assert!(
        output.contains("COMMIT_ERROR batch=3 epoch=250 "),
        "{output}"
    );
    assert!(
        output.contains("transport_status=10 transport_epoch=210 transport_count=1"),
        "{output}"
    );
    assert!(output.contains("COMMIT_OK batch=4 epoch=251 "), "{output}");
}

fn live_output(binary: &Path) {
    let mut child = Command::new(binary)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let stream = child.stdout.take().unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    let reader = std::thread::spawn(move || {
        for line in BufReader::new(stream).lines() {
            if sender.send(line.unwrap()).is_err() {
                break;
            }
        }
    });
    let received =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<(), String> {
            let next = || {
                receiver
                    .recv_timeout(Duration::from_secs(7))
                    .map_err(|error| error.to_string())
            };
            assert_eq!(next()?, "READY HostBatchV2");
            input.write_all(b"PROTOCOL HostBatchV2\n").unwrap();
            assert_eq!(next()?, "PROTOCOL_OK HostBatchV2");
            input
                .write_all(b"BEGIN 10\nRX 0 STANDARD 0 800 4 78563412\nCOMMIT\n")
                .unwrap();
            let output = next()?;
            assert!(output.starts_with("OUT epoch=10 "), "{output}");
            assert!(
                output.ends_with("id=801 length=4 data=78563412"),
                "{output}"
            );
            let receipt = next()?;
            assert!(
                receipt.starts_with("COMMIT_OK batch=1 epoch=10 "),
                "{receipt}"
            );
            assert!(child.try_wait().unwrap().is_none());
            // stdin is still open: neither output nor receipt can come from
            // process-exit flushing.
            input.write_all(b"BEGIN 10\nCOMMIT\n").unwrap();
            let receipt = next()?;
            assert!(
                receipt.starts_with("COMMIT_OK batch=2 epoch=10 "),
                "{receipt}"
            );
            assert!(child.try_wait().unwrap().is_none());
            Ok(())
        }));
    drop(input);
    let started = std::time::Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > Duration::from_secs(7) {
            child.kill().unwrap();
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let status = child.wait().unwrap();
    drop(receiver);
    reader.join().unwrap();
    match received {
        Ok(result) => result.unwrap(),
        Err(panic) => std::panic::resume_unwind(panic),
    }
    assert!(status.success());
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_host_batch_commits_refuses_and_closes_on_faults() {
    let built = host_batch_project();
    let binary = &built.binary;
    let directory = |name: &str| built.scratch.0.join("commit").join(name);
    live_output(binary);
    // The 801 frame is refused as an input: 0x321 is a transmitted PDU.
    let text = run(
        binary,
        &directory("basic"),
        b"BEGIN 0\nRX 0 STANDARD 0 800 4 78563412\nCOMMIT\nBEGIN 10\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\nBEGIN 10\nCOMMIT\nBEGIN 11\nRX 0 STANDARD 0 801 4 00000000\nCOMMIT\nBEGIN 11\nCOMMIT\n",
    );
    assert_eq!(text.matches("COMMIT_OK ").count(), 4, "{text}");
    assert_eq!(text.matches("REJECT ").count(), 1, "{text}");
    assert_eq!(text.matches("OUT epoch=").count(), 2, "{text}");
    for expected in [
        "COMMIT_OK batch=1 epoch=0 sequence=2 input_first=1 inputs=1",
        "OUT epoch=10 sequence=13 ticket=1 pdu=0 channel=0 format=STANDARD fd=0 id=801 length=4 data=78563412",
        "OUT epoch=10 sequence=14 ticket=2 pdu=1 channel=0 format=STANDARD fd=0 id=1800 length=8 data=0762123412345678",
        "COMMIT_OK batch=2 epoch=10 sequence=16 input_first=12 inputs=1",
        "COMMIT_OK batch=3 epoch=10 sequence=17 input_first=0 inputs=0",
        "REJECT status=8 epoch=10 sequence=17",
        "COMMIT_OK batch=4 epoch=11 sequence=19 input_first=0 inputs=0",
    ] {
        assert!(text.contains(expected), "{expected}: {text}");
    }
    // An epoch going back is refused before any state change.
    let text = run(
        binary,
        &directory("epoch-back"),
        b"BEGIN 10\nCOMMIT\nBEGIN 9\nRX 0 STANDARD 0 800 4 78563412\nCOMMIT\nBEGIN 20\nCOMMIT\n",
    );
    assert!(text.contains("REJECT status=8 epoch=10 "), "{text}");
    assert_eq!(text.matches("COMMIT_OK ").count(), 2, "{text}");
    assert_eq!(
        frames(&text, TRANSMIT),
        owned(&[(10, "00000000"), (20, "00000000")])
    );
    // A malformed diagnostic frame discards the whole batch.
    let text = run(
        binary,
        &directory("diagnostic-dlc"),
        b"BEGIN 10\nRX 0 STANDARD 0 800 4 78563412\nRX 0 STANDARD 0 1792 3 022212\nCOMMIT\nBEGIN 10\nCOMMIT\n",
    );
    assert_eq!(text.matches("REJECT ").count(), 1, "{text}");
    assert!(
        text.contains("REJECT status=8 epoch=0 sequence=0"),
        "{text}"
    );
    assert!(
        text.contains("data=00000000") && !text.contains("data=78563412"),
        "{text}"
    );
    // 256 inputs fit one batch; the 257th refuses the batch.
    let mut bounded = String::from("BEGIN 0\n");
    for _ in 0..256 {
        bounded.push_str("RX 0 STANDARD 0 800 4 78563412\n");
    }
    bounded.push_str("COMMIT\nBEGIN 10\nCOMMIT\n");
    let text = run(binary, &directory("capacity256"), bounded.as_bytes());
    assert_eq!(text.matches("COMMIT_OK ").count(), 2, "{text}");
    assert!(text.contains("inputs=256 status=0"), "{text}");
    assert!(text.contains("data=78563412"), "{text}");
    let overflow = bounded.replacen("COMMIT\n", "RX 0 STANDARD 0 800 4 78563412\nCOMMIT\n", 1);
    let text = run(binary, &directory("capacity257"), overflow.as_bytes());
    assert_eq!(text.matches("REJECT ").count(), 2, "{text}");
    assert_eq!(text.matches("COMMIT_OK ").count(), 1, "{text}");
    assert!(
        text.contains("data=00000000") && !text.contains("data=78563412"),
        "{text}"
    );
    // One batch spans at most 1000 ms; the maximum span runs every period.
    let text = run(
        binary,
        &directory("span"),
        b"BEGIN 1001\nCOMMIT\nBEGIN 1000\nCOMMIT\n",
    );
    assert_eq!(text.matches("REJECT ").count(), 2, "{text}");
    assert!(text.contains("COMMIT_OK batch=1 epoch=1000 "), "{text}");
    assert_eq!(frames(&text, TRANSMIT), periodic(&[], 1000), "{text}");
    let dropped = text
        .lines()
        .find_map(|line| line.split("trace_dropped=").nth(1))
        .unwrap()
        .parse::<u64>()
        .unwrap();
    assert!(dropped > 0, "{text}");
    // N_Cr is 200 ms: a CF at the exact deadline is consumed first.
    let text = run(
        binary,
        &directory("receive-deadline"),
        b"BEGIN 10\nRX 0 STANDARD 0 1792 8 1008221234000000\nCOMMIT\nBEGIN 210\nRX 0 STANDARD 0 1792 8 2100000000000000\nCOMMIT\n",
    );
    assert!(!text.contains("COMMIT_ERROR "), "{text}");
    assert_eq!(
        frames(&text, RESPONSE),
        owned(&[(10, "3000000000000000"), (210, "037F221300000000")]),
        "{text}"
    );
    // A FF arriving while the Dcm still owns an unanswered request is refused
    // by StartOfReception: no FC is sent and the pending request is served.
    let text = run(
        binary,
        &directory("busy-connection"),
        b"BEGIN 1\nRX 0 STANDARD 0 1792 8 0322123400000000\nRX 0 STANDARD 0 1792 8 1009221234123412\nCOMMIT\nBEGIN 2\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\n",
    );
    assert!(!text.contains("COMMIT_ERROR "), "{text}");
    assert!(text.contains("COMMIT_OK batch=2 epoch=2 "), "{text}");
    assert_eq!(
        frames(&text, RESPONSE),
        owned(&[(1, "0762123400000000"), (2, "0762123400000000")]),
        "{text}"
    );
    for (name, bad) in [
        ("ctrl-z", b"COMMIT\x1asuffix".as_slice()),
        ("embedded-nul", b"COMMIT\0suffix".as_slice()),
        ("utf8", b"COMMIT\xffsuffix".as_slice()),
    ] {
        let mut script = b"BEGIN 0\nRX 0 STANDARD 0 800 4 78563412\n".to_vec();
        script.extend_from_slice(bad);
        script.extend_from_slice(b"\nCOMMIT\nBEGIN 10\nCOMMIT\n");
        let text = run(binary, &directory(name), &script);
        assert_eq!(text.matches("REJECT ").count(), 2, "{text}");
        assert!(
            text.contains("data=00000000") && !text.contains("data=78563412"),
            "{text}"
        );
    }

    let text = run(binary, &directory("cr-eof"), b"BEGIN 0\r\nCOMMIT\r");
    assert_eq!(text.matches("COMMIT_OK ").count(), 1, "{text}");
    let mut oversized = b"BEGIN 0\n".to_vec();
    oversized.extend(std::iter::repeat_n(b'X', 161));
    oversized.extend_from_slice(b"\nCOMMIT\nBEGIN 1\nCOMMIT\n");
    let text = run(binary, &directory("oversized-line"), &oversized);
    assert_eq!(text.matches("REJECT ").count(), 2, "{text}");
    assert_eq!(text.matches("COMMIT_OK ").count(), 1, "{text}");

    // Compile the sealed production writer in the same control TU; the
    // fixture calls that exact function rather than simulating I/O refusal.
    let faults = built.scratch.0.join("host-batch-faults.c");
    fs::write(
        &faults,
        format!(
            "#define main production_main\n#define batch production_batch\n#define control production_control\n{}\n#undef main\n#undef batch\n#undef control\n{}",
            fs::read_to_string(built.project.join("integration/src/ecu_host_batch.c")).unwrap(),
            fs::read_to_string(root().join("core/tests/fixtures/host-batch/host_batch_faults.c")).unwrap()
        ),
    )
    .unwrap();
    let fault_build = build("probe", Some(&faults), &built.scratch, &built.project);
    // The single-chain `overflow` mode is not replayed: it injects at startup
    // stage 8, which the mainline bootstrap does not have, and the mainline
    // cannot queue more than its one Tx hardware object holds (output
    // reuse is gated by the host confirmation).
    for mode in ["fail", "block", "sequence", "write", "closed"] {
        let directory = built.scratch.0.join("faults").join(mode);
        fs::create_dir_all(&directory).unwrap();
        let started = std::time::Instant::now();
        let mut child = Command::new(super::tooling::native_binary(&fault_build, "ecu_probe"))
            .arg(mode)
            .stdout(fs::File::create(directory.join("stdout")).unwrap())
            .stderr(fs::File::create(directory.join("stderr")).unwrap())
            .spawn()
            .unwrap();
        while child.try_wait().unwrap().is_none() {
            if started.elapsed() > Duration::from_secs(8) {
                child.kill().unwrap();
                child.wait().unwrap();
                panic!("{mode} failed to close within its host watchdog");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let result = child.wait().unwrap();
        let mut text = fs::read_to_string(directory.join("stdout")).unwrap();
        text.push_str(&fs::read_to_string(directory.join("stderr")).unwrap());
        if mode == "sequence" {
            assert!(result.success(), "{text}");
            assert!(
                text.contains("before_state_change=pass final_identity=pass"),
                "{text}"
            );
            assert!(
                text.contains("fault_commit epoch=0 sequence=18446744073709551615"),
                "{text}"
            );
        } else {
            assert_eq!(result.code(), Some(7), "{text}");
            assert_eq!(text.matches("fault_output ").count(), 1, "{text}");
            assert!(!text.contains("fault_commit "), "{text}");
            if matches!(mode, "write" | "closed") {
                assert!(
                    text.contains(&format!("physical_{mode} failed no_receipt ticket=")),
                    "{text}"
                );
                assert!(!text.contains("COMMIT_OK"), "{text}");
            }
            if mode == "block" {
                assert!(started.elapsed() >= Duration::from_millis(4500));
            }
        }
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn host_batch_native_output_backpressure() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let root = root();
    let paths = std::env::join_paths([
        root.join("tools/python/src"),
        root.join("tests/python/native"),
    ])
    .unwrap();
    let script = root.join("core/tests/fixtures/host-batch/output_backpressure.py");
    for variant in ["control", "no-observer", "no-exit"] {
        let name = format!("native-output-backpressure-{variant}");
        let result = super::tooling::run_public_command(
            Command::new(super::tooling::execution_settings().python)
                .arg("-B")
                .arg(&script)
                .arg(&project)
                .arg(scratch.0.join(&name))
                .arg(variant)
                .env("PYTHONPATH", &paths),
            &scratch.0,
            &name,
            Duration::from_secs(180),
        );
        require_success(&result);
        print!("{}", String::from_utf8_lossy(&result.stdout));
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn probe_confirms_only_fully_written_output() {
    let built = host_batch_project();
    let output = build(
        "probe",
        Some(&root().join("core/tests/fixtures/host-batch/probe_io.c")),
        &built.scratch,
        &built.project,
    );
    for closed in [false, true] {
        let mut command = Command::new(super::tooling::native_binary(&output, "ecu_probe"));
        if closed {
            command.arg("closed");
        }
        let result = super::tooling::run_public_command(
            &mut command,
            &built.scratch.0,
            if closed {
                "probe-closed"
            } else {
                "probe-complete"
            },
            Duration::from_secs(15),
        );
        let text = String::from_utf8_lossy(&result.stdout);
        let errors = String::from_utf8_lossy(&result.stderr);
        assert_eq!(
            result.status.code(),
            Some(if closed { 7 } else { 0 }),
            "{text}{errors}"
        );
        if closed {
            assert!(text.is_empty() && errors.is_empty(), "{text}{errors}");
        } else {
            assert_eq!(text.matches("ecu_output epoch=").count(), 2, "{text}");
            assert_eq!(errors, "confirmed\nconfirmed\nCOM_TX_REJECT_END count=0\n");
            assert!(text.contains("ecu_probe completed=20"), "{text}");
        }
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn host_batch_refuses_invalid_output_fields_and_distinguishes_read_errors() {
    let built = host_batch_project();
    let output = build(
        "probe",
        Some(&root().join("core/tests/fixtures/host-batch/batch_io.c")),
        &built.scratch,
        &built.project,
    );
    for mode in ["fields", "read-error", "read-eof"] {
        let result = super::tooling::run_public_command(
            Command::new(super::tooling::native_binary(&output, "ecu_probe"))
                .arg(mode)
                .stdin(Stdio::null()),
            &built.scratch.0,
            mode,
            Duration::from_secs(15),
        );
        let text = String::from_utf8_lossy(&result.stdout);
        let errors = String::from_utf8_lossy(&result.stderr);
        assert_eq!(
            errors,
            if mode == "read-eof" {
                "COM_TX_REJECT_END count=0\n"
            } else {
                ""
            }
        );
        if mode == "fields" {
            assert!(result.status.success(), "{text}{errors}");
            assert_eq!(text.lines().count(), 2, "{text}");
            assert_eq!(
                text.lines().next().unwrap(),
                "OUT epoch=18446744073709551615 sequence=18446744073709551615 ticket=18446744073709551615 pdu=0 channel=0 format=STANDARD fd=0 id=2047 length=8 data=ffffffffffffffff"
            );
            assert!(text.contains("COMMIT_OK batch=18446744073709551615 epoch=18446744073709551615 sequence=18446744073709551615 input_first=18446744073709551615 inputs=256 status=0 input_status=0 transport_status=0 transport_epoch=18446744073709551615 transport_count=65535\n"), "{text}");
        } else {
            assert_eq!(
                result.status.code(),
                Some(if mode == "read-error" { 7 } else { 0 }),
                "{text}{errors}"
            );
            assert!(text.starts_with("READY HostBatchV2\n"), "{text}");
            assert!(
                text.contains(if mode == "read-error" {
                    "lifecycle=Closed state=Failed reason=7"
                } else {
                    "lifecycle=Closed state=Ready reason=0"
                }),
                "{text}"
            );
            assert!(!text.contains("COMMIT_OK"), "{text}");
        }
    }
}

/// Reception and confirmation origins share logical milliseconds, including an input
/// submitted after its epoch already ticked. Verifies: SWS_CanTp_00312、00315、00313、00316
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_receive_timers_use_complete_periods() {
    let built = host_batch_project();
    let seed = (0, &[(RECEIVE, "78563412")][..]);
    let tx = (10, &[(REQUEST, "0522123412340000")][..]);
    let rx = (10, &[(REQUEST, "1014221234123412")][..]);
    let cf1 = &[(REQUEST, "2134123412341234")][..];
    let cf2 = &[(REQUEST, "2234123412341234")][..];
    let wait = &[(REQUEST, "3100000000000000")][..];
    let cts = &[(REQUEST, "3000000000000000")][..];
    for already_ticked in [false, true] {
        for late in [false, true] {
            let at = 250 + u64::from(late);
            let mut batches = vec![rx];
            if already_ticked {
                batches.push((50, &[]));
            }
            batches.extend([(50, cf1), (at, cf2)]);
            let text = run(
                &built.binary,
                &built.scratch.0.join(format!("cf-{already_ticked}-{late}")),
                script(&batches).as_bytes(),
            );
            if late {
                assert!(
                    text.contains(" transport_epoch=250 transport_count=1"),
                    "{text}"
                );
                assert!(text.contains("COMMIT_ERROR "), "{text}");
                assert_eq!(frames(&text, RESPONSE), owned(&[(10, "3000000000000000")]));
            } else {
                assert!(!text.contains("COMMIT_ERROR "), "{text}");
                assert_eq!(
                    frames(&text, RESPONSE),
                    owned(&[(10, "3000000000000000"), (250, "037F221300000000")]),
                    "{text}"
                );
            }
            for flow in [wait, cts] {
                let at = 211 + u64::from(late);
                let mut batches = vec![seed, tx];
                if already_ticked {
                    batches.push((11, &[]));
                }
                batches.extend([(11, wait), (at, flow)]);
                if flow == wait && !late {
                    batches.push((212, cts));
                }
                let name = format!("fc-{already_ticked}-{late}-{}", flow[0].1);
                let text = run(
                    &built.binary,
                    &built.scratch.0.join(name),
                    script(&batches).as_bytes(),
                );
                if late {
                    assert!(text.contains("COMMIT_ERROR "), "{text}");
                    assert!(
                        text.contains(" transport_epoch=211 transport_count=1"),
                        "{text}"
                    );
                    assert_eq!(frames(&text, RESPONSE), owned(&[(10, "100D621234123456")]));
                } else {
                    assert!(!text.contains("COMMIT_ERROR "), "{text}");
                    let sent = if flow == wait { 212 } else { 211 };
                    assert_eq!(
                        frames(&text, RESPONSE),
                        owned(&[(10, "100D621234123456"), (sent, "2178123412345678")]),
                        "{text}"
                    );
                }
            }
        }
    }
}

/// The native single-frame mailbox entry also injects before the pending cycle.
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_frame_input_keeps_the_receive_deadline() {
    let built = super::Scratch::new();
    let (project, _) = super::single_component_project(&built.0, super::tooling::native_target());
    let output = build(
        "probe",
        Some(&root().join("core/tests/fixtures/host-batch/cantp_frame_timer.c")),
        &built,
        &project,
    );
    let result = super::tooling::run_public_command(
        &mut Command::new(super::tooling::native_binary(&output, "ecu_probe")),
        &built.0,
        "frame-timer",
        Duration::from_secs(30),
    );
    require_success(&result);
    let text = String::from_utf8(result.stdout).unwrap();
    assert!(
        text.contains("frame_timer deadline=250 accepted=1 no_timeout=1"),
        "{text}"
    );
    assert!(
        text.contains("lifecycle=Closed state=Ready reason=0"),
        "{text}"
    );
}

/// A busy upper layer exposes N_Cs without changing the selected CanTp configuration.
/// Verifies: SWS_CanTp_00184、00280
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_cts_starts_a_complete_copy_timeout() {
    let built = super::Scratch::new();
    let (project, _) = super::single_component_project(&built.0, super::tooling::native_target());
    let control = built.0.join("copy-timeout.c");
    fs::write(
        &control,
        format!(
            "{}\n{}",
            fs::read_to_string(project.join("integration/src/ecu_host_batch.c")).unwrap(),
            fs::read_to_string(
                root().join("core/tests/fixtures/host-batch/host_batch_copy_timeout.c")
            )
            .unwrap()
        ),
    )
    .unwrap();
    let output = build("test", Some(&control), &built, &project);
    let binary = super::tooling::native_binary(&output, "ecu_probe");
    for already_ticked in [false, true] {
        let mut batches = vec![(10, &[(REQUEST, "0522123412340000")][..])];
        if already_ticked {
            batches.push((11, &[]));
        }
        batches.extend([
            (11, &[(REQUEST, "3000000000000000")][..]),
            (210, &[]),
            (211, &[]),
            (212, &[(REQUEST, READ)][..]),
        ]);
        let text = run(
            &binary,
            &built.0.join(format!("copy-{already_ticked}")),
            script(&batches).as_bytes(),
        );
        let commits = text
            .lines()
            .filter(|line| line.starts_with("COMMIT_"))
            .collect::<Vec<_>>();
        assert_eq!(commits.len(), batches.len(), "{text}");
        let before = if already_ticked { 3 } else { 2 };
        assert!(commits[before].starts_with("COMMIT_OK "), "{text}");
        assert!(commits[before + 1].starts_with("COMMIT_ERROR "), "{text}");
        assert!(
            commits[before + 1].contains(" transport_epoch=211 transport_count=1"),
            "{text}"
        );
        assert!(commits[before + 2].starts_with("COMMIT_OK "), "{text}");
        assert_eq!(
            frames(&text, RESPONSE),
            owned(&[(10, "100D621234000000"), (212, "0762123400000000")]),
            "{text}"
        );
    }
}

/// The host thread may confirm a frame sent from a batch input before or after
/// that epoch's cycle; the test build forces the early order. N_Cr runs from
/// the FC confirmation either way (200 ms after epoch 10).
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_confirmation_timers_ignore_host_confirmation_order() {
    let built = super::Scratch::new();
    let (project, _) = super::single_component_project(&built.0, super::tooling::native_target());
    let control = built.0.join("confirmation-order.c");
    fs::write(
        &control,
        format!(
            "{}\n{}",
            fs::read_to_string(project.join("integration/src/ecu_host_batch.c")).unwrap(),
            fs::read_to_string(
                root().join("core/tests/fixtures/host-batch/host_batch_confirmation_order.c")
            )
            .unwrap()
        ),
    )
    .unwrap();
    let output = build("test", Some(&control), &built, &project);
    let binary = super::tooling::native_binary(&output, "ecu_probe");
    let directory = |name: &str| built.0.join("confirmation-order").join(name);
    let text = run(
        &binary,
        &directory("on-deadline"),
        b"BEGIN 10\nRX 0 STANDARD 0 1792 8 1008221234000000\nCOMMIT\nBEGIN 210\nRX 0 STANDARD 0 1792 8 2100000000000000\nCOMMIT\n",
    );
    assert!(!text.contains("COMMIT_ERROR "), "{text}");
    assert_eq!(
        frames(&text, RESPONSE),
        owned(&[(10, "3000000000000000"), (210, "037F221300000000")]),
        "{text}"
    );
    let text = run(
        &binary,
        &directory("late"),
        b"BEGIN 10\nRX 0 STANDARD 0 1792 8 1008221234000000\nCOMMIT\nBEGIN 211\nRX 0 STANDARD 0 1792 8 2100000000000000\nCOMMIT\n",
    );
    assert!(
        text.contains("COMMIT_ERROR batch=2 epoch=211 ")
            && text.contains(" transport_status=10 transport_epoch=210 transport_count=1"),
        "{text}"
    );
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn single_component_native_batch_boundary_and_confirmations() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let output = build(
        "probe",
        Some(&root().join("core/tests/fixtures/host-batch/host_batch_native.c")),
        &scratch,
        &project,
    );
    let result = super::tooling::run_public_command(
        &mut Command::new(super::tooling::native_binary(&output, "ecu_probe")),
        &scratch.0,
        "native-batch",
        Duration::from_secs(15),
    );
    require_success(&result);
    assert!(
        String::from_utf8(result.stdout).unwrap().contains(
            "native_batch capacity=256 refusal=257 same_epoch=0 future_requires_tick=pass confirmations=pass second_producer=refused"
        )
    );
}

/// A consumer may mutate its own files without changing another consumer's
/// executable, or turning a changed sealed input into a cached success.
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn shared_host_batch_builds_isolate_mutating_consumers() {
    let first = host_batch_project();
    let second = host_batch_project();
    assert_ne!(first.binary, second.binary);
    assert_ne!(first.project, second.project);
    let original = fs::read(&second.binary).unwrap();
    assert_eq!(fs::read(&first.binary).unwrap(), original);
    fs::write(&first.binary, b"corrupted consumer executable").unwrap();
    fs::write(
        first.project.join("bsw/comm/Com/src/Com.c"),
        b"#error corrupted consumer source\n",
    )
    .unwrap();
    assert_eq!(fs::read(&second.binary).unwrap(), original);
    let third = host_batch_project();
    assert_eq!(fs::read(&third.binary).unwrap(), original);
    for built in [&second, &third] {
        let text = run(
            &built.binary,
            &built.scratch.0.join("isolated"),
            b"BEGIN 10\nRX 0 STANDARD 0 800 4 78563412\nCOMMIT\nBEGIN 20\nCOMMIT\n",
        );
        assert_eq!(
            frames(&text, TRANSMIT),
            owned(&[(10, "78563412"), (20, "78563412")])
        );
    }
    // Corrupting a C source file must fail compilation rather than reusing a cached image.
    let rejected = std::panic::catch_unwind(|| {
        super::sealed_builds::host_batch(&first.project, &first.scratch.0.join("changed-build"));
    });
    let error = rejected.expect_err("modified project reused an earlier successful build");
    let message = error
        .downcast_ref::<String>()
        .map(String::as_str)
        .or_else(|| error.downcast_ref::<&str>().copied())
        .unwrap();
    assert!(message.contains("corrupted consumer source"), "{message}");
    assert!(
        !super::tooling::native_binary(&first.scratch.0.join("changed-build"), "ecu_host_batch")
            .exists()
    );
}

/// Both delivered mains consume actual COM/PduR/CanIf refusals through the delivered tool.
#[test]
fn com_lower_refusals_reach_both_normal_consumers_and_kill_compiled_mutations() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let mut command = super::tooling::python_command();
    command
        .arg(root().join("core/tests/fixtures/com-rejection/consumers.py"))
        .arg(&project)
        .arg(scratch.0.join("observations"));
    require_success(&super::tooling::run_public_command(
        &mut command,
        &scratch.0,
        "com-refusal-consumers",
        Duration::from_secs(900),
    ));
}

#[test]
fn normal_verify_consumes_both_native_diagnostic_streams() {
    let scratch = super::Scratch::new();
    let (project, _) = super::single_component_project(&scratch.0, super::tooling::native_target());
    let mut command = super::tooling::python_command();
    command
        .arg(root().join("core/tests/fixtures/com-rejection/normal_verify.py"))
        .arg(&project)
        .arg(scratch.0.join("verification"));
    require_success(&super::tooling::run_public_command(
        &mut command,
        &scratch.0,
        "normal-com-refusal-verification",
        Duration::from_secs(360),
    ));
}

#[test]
fn host_batch_maps_signed_intel_rx_to_motorola_tx_in_independent_frame_positions() {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};

    let scratch = Scratch::new();
    use super::mainline::{named, parameter, xml_edit};
    use autosar_config_core::integration::{IntegrationEdit, SignalSetting};
    let mut sources = super::integer_signal_sources();
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| named(node, "I-SIGNAL-TO-I-PDU-MAPPING", "TxValueMap"),
        |xml| xml.replace("MOST-SIGNIFICANT-BYTE-FIRST", "MOST-SIGNIFICANT-BYTE-LAST"),
    );
    parameter(
        &mut sources,
        "TxValue",
        "ComSignalEndianness",
        "LITTLE_ENDIAN",
    );
    let root = scratch.0.join("signal-layout");
    let mut workspace = super::mainline::live_pipeline_workspace(&root, &sources);
    let tx = workspace
        .inspect_integration()
        .description
        .unwrap()
        .signals
        .into_iter()
        .find(|s| !s.receive)
        .unwrap();
    workspace
        .edit_integration(IntegrationEdit {
            signal_settings: [(tx.port, vec![SignalSetting::BigEndian(true)])].into(),
            ..Default::default()
        })
        .unwrap();
    workspace.save().unwrap();
    let plan = autosar_config_core::Workspace::open_project_manifest(
        &root.join("workbench-project.json"),
        &root.join("cache"),
    )
    .unwrap()
    .saved_integration_plan()
    .unwrap();
    let source = scratch.0.join("Ingress.c");
    fs::write(
        &source,
        r#"#include "Rte_Ingress.h"
#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_CODE void Ingress_Periodic(void)
{
    sint16 value = 0;
    if (Rte_Read_RxValue_Value(&value) == E_OK) {
        (void)Rte_Write_TxValue_Value(value);
    }
}


Ingress_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType data)
{
    data[0] = 0u;
    data[1] = 0u;
    data[2] = 0u;
    data[3] = 0u;
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#,
    )
    .unwrap();
    let project = scratch.0.join("project");
    prepare_ecu_project_with_applications(
        &plan,
        super::tooling::native_target(),
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: source,
        }],
    )
    .unwrap()
    .generate(&project)
    .unwrap();
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch-build"));
    let result = run(
        &binary,
        &scratch.0.join("wire"),
        b"BEGIN 10\nRX 0 STANDARD 0 800 4 55a07fcc\nCOMMIT\n",
    );
    let output: Vec<_> = result
        .lines()
        .filter(|line| line.starts_with("OUT "))
        .map(|line| {
            (
                field(line, "id="),
                field(line, "length="),
                field(line, "data="),
            )
        })
        .collect();
    assert_eq!(output, [("801", "4", "003fd000")], "{result}");
}

#[test]
fn generated_host_batch_forwards_cross_channel_pdus_and_preserves_com_state() {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    for count in [2, 4, 6] {
        let scratch = super::Scratch::new();
        let sources = crate::support::multichannel::gateway_sources(count);
        let plan = if count == 4 {
            use autosar_config_core::integration::{ConnectionEdit, IntegrationEdit};
            let root = scratch.0.join("route-edit");
            let mut workspace = super::mainline::live_pipeline_workspace(&root, &sources);
            let report = workspace.inspect_integration();
            let destinations: Vec<_> = ["Gateway0", "Gateway2"]
                .map(|name| {
                    report
                        .connections
                        .iter()
                        .find(|entry| {
                            entry.object.ends_with(&format!("/{name}"))
                                && entry.definition.ends_with("/PduRDestPduRRef")
                        })
                        .unwrap()
                })
                .into();
            let connections = [0, 1]
                .map(|index| ConnectionEdit {
                    object: destinations[index].object.clone(),
                    definition: destinations[index].definition.clone(),
                    target: destinations[1 - index].current.clone(),
                })
                .into();
            workspace
                .edit_integration(IntegrationEdit {
                    connections,
                    ..Default::default()
                })
                .unwrap();
            workspace.save().unwrap();
            autosar_config_core::Workspace::open_project_manifest(
                &root.join("workbench-project.json"),
                &root.join("cache"),
            )
            .unwrap()
            .saved_integration_plan()
            .unwrap()
        } else {
            super::build(&sources).unwrap_or_else(|issues| panic!("{count}: {issues:#?}"))
        };
        let fixture = fs::read_to_string(
            root().join("core/tests/fixtures/component-pipeline/applications/Ingress.c"),
        )
        .unwrap();
        let application = scratch.0.join("Ingress.c");
        let read = (0..count).map(|index| {
            let suffix = if index == 0 { String::new() } else { index.to_string() };
            format!(
                "    uint32 value{index} = 0u;\n    const Std_ReturnType status{index} = Rte_Read_RxValue{suffix}_Value(&value{index});\n    (void)Rte_Write_TxValue{suffix}_Value((value{index} & 0x00ffffffu) | ((uint32)status{index} << 24u));\n"
            )
        }).collect::<String>();
        let (before, periodic) = fixture
            .split_once("    (void)Ingress_RecordActor();\n")
            .unwrap();
        let (_, after) = periodic.split_once("\n}\n/* MR12 RULE 8.7").unwrap();
        fs::write(
            &application,
            format!("{before}    (void)Ingress_RecordActor();\n{read}}}\n/* MR12 RULE 8.7{after}"),
        )
        .unwrap();
        let project = scratch.0.join("project");
        prepare_ecu_project_with_applications(
            &plan,
            super::tooling::native_target(),
            &[ApplicationSource {
                component_instance: "/Application/Pipeline/IngressInstance".into(),
                path: application,
            }],
        )
        .unwrap()
        .generate(&project)
        .unwrap();
        let binary =
            super::sealed_builds::host_batch(&project, &scratch.0.join("host-batch-build"));
        let mut baseline = String::from("BEGIN 1\n");
        for channel in 1..count {
            baseline.push_str(&format!(
                "RX {channel} STANDARD 0 800 4 {channel:02x}123400\n"
            ));
        }
        baseline.push_str("COMMIT\nBEGIN 10\nCOMMIT\nBEGIN 30\nCOMMIT\nBEGIN 40\nCOMMIT\n");
        let control = run(
            &binary,
            &scratch.0.join("with-no-forwarding"),
            baseline.as_bytes(),
        );
        let injected = baseline.replace(
            "BEGIN 10\n",
            "BEGIN 10\nRX 0 EXTENDED 1 933 12 0102030405060708090a0b0c\n",
        );
        let result = run(
            &binary,
            &scratch.0.join("single-channel"),
            injected.as_bytes(),
        );
        let com_records = |trace: &str| {
            trace
                .lines()
                .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "801")
                .map(|line| {
                    [
                        field(line, "epoch=").to_owned(),
                        field(line, "channel=").to_owned(),
                        field(line, "data=").to_owned(),
                    ]
                })
                .collect::<Vec<_>>()
        };
        let prior = com_records(&control);
        assert!(
            prior
                .iter()
                .any(|record| record[1] == "1" && record[2].starts_with("011234"))
        );
        assert_ne!(
            prior
                .iter()
                .find(|record| record[0] == "10" && record[1] == "1")
                .unwrap()[2],
            prior
                .iter()
                .find(|record| record[0] == "40" && record[1] == "1")
                .unwrap()[2],
            "the comparison must include the receive deadline transition: {control}"
        );
        assert_eq!(prior, com_records(&result));
        let forwarded = |trace: &str| {
            trace
                .lines()
                .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "934")
                .map(|line| {
                    [
                        "epoch=", "pdu=", "channel=", "format=", "fd=", "length=", "data=",
                    ]
                    .map(|key| field(line, key).to_owned())
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(
            forwarded(&result),
            [[
                "10".to_owned(),
                (count + 1).to_string(),
                (count - 1).to_string(),
                "EXTENDED".into(),
                "1".into(),
                "12".into(),
                "0102030405060708090a0b0c".into()
            ]],
            "{result}"
        );
        assert_eq!(result.matches("COMMIT_OK ").count(), 4, "{result}");

        let mut script = String::new();
        let mut expected = Vec::new();
        for source in 0..count {
            let from = count - 1 - source;
            let next = if count == 4 && source % 2 == 0 {
                (source + 3) % count
            } else {
                (source + 1) % count
            };
            let to = count - 1 - next;
            let epoch = source + 1;
            let (format, fd, length, payload) = if source % 2 == 0 {
                ("STANDARD", 0, 4, format!("{source:02x}102030"))
            } else {
                (
                    "EXTENDED",
                    1,
                    12,
                    format!("{source:02x}0102030405060708090a0b"),
                )
            };
            script.push_str(&format!(
                "BEGIN {epoch}\nRX {from} {format} {fd} 933 {length} {payload}\nCOMMIT\n"
            ));
            expected.push([
                epoch.to_string(),
                (count + 1 + next).to_string(),
                to.to_string(),
                "EXTENDED".to_owned(),
                fd.to_string(),
                length.to_string(),
                payload,
            ]);
        }
        let result = run(
            &binary,
            &scratch.0.join("all-gateway-routes"),
            script.as_bytes(),
        );
        assert_eq!(forwarded(&result), expected, "{result}");
        assert_eq!(result.matches("COMMIT_OK ").count(), count, "{result}");
    }
}

/* Verifies: SWS_Rte_02598, SWS_Rte_01094, SWS_Rte_02572, SWS_Rte_07673, SWS_Rte_01292,
 * SWS_Com_00301 */
#[test]
fn generated_fifo_preserves_burst_order_and_raises_data_received_event() {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};

    for (deferred, group, receiver_task) in [
        (false, false, None),
        (true, false, None),
        (false, true, None),
        (true, true, None),
        (false, true, Some(false)),
        (true, true, Some(true)),
    ] {
        let scratch = Scratch::new();
        let mut sources = if group {
            crate::support::com_phase_two::grouped_receiver_sources(deferred)
        } else {
            mainline::queued_component_sources(deferred)
        };
        if let Some(extended) = receiver_task {
            crate::support::com_phase_two::map_receive_worker(&mut sources, extended);
        }
        let plan = mainline::build(&sources)
            .unwrap_or_else(|issues| panic!("group={group}, deferred={deferred}: {issues:#?}"));
        let source = scratch.0.join("Ingress.c");
        let mut code = crate::support::com_phase_two::receiver_application(group);
        if receiver_task.is_some() {
            code = code
                .replace(
                    "#include \"Rte_Ingress.h\"",
                    "#include \"Rte_Ingress.h\"\n#include \"Os_Host.h\"",
                )
                .replace(
                    "static boolean received_event",
                    "static volatile Os_Atomic32Type received_event",
                )
                .replace(
                    "received_event = TRUE;",
                    "(void)Os_HostAtomicExchange(&received_event, 1);",
                )
                .replace(
                    "if (received_event)",
                    "if (Os_HostAtomicLoad(&received_event) != 0)",
                );
        }
        fs::write(&source, code).unwrap();
        let project = scratch.0.join("project");
        prepare_ecu_project_with_applications(
            &plan,
            tooling::native_target(),
            &[ApplicationSource {
                component_instance: "/Application/Pipeline/IngressInstance".into(),
                path: source,
            }],
        )
        .unwrap_or_else(|issues| panic!("{issues:#?}"))
        .generate(&project)
        .unwrap();
        let binary = sealed_builds::host_batch(&project, &scratch.0.join("build"));
        let burst = if group {
            [
                (RECEIVE, "013f800000112233"),
                (RECEIVE, "0040000000445566"),
                (RECEIVE, "0140400000778899"),
            ]
        } else {
            [
                (RECEIVE, "11000000"),
                (RECEIVE, "22000000"),
                (RECEIVE, "33000000"),
            ]
        };
        let batches = script(&[(10, &[]), (11, &burst), (40, &[])]);
        let output = run(&binary, &scratch.0.join("wire"), batches.as_bytes());
        let samples = output
            .lines()
            .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "801")
            .map(|line| (field(line, "epoch="), field(line, "data=")))
            .collect::<Vec<_>>();
        assert_eq!(
            samples,
            [
                ("10", "ff000083"),
                ("20", "11000140"),
                ("30", "22000100"),
                ("40", "ff000183")
            ],
            "group={group}, deferred={deferred}, receiver_task={receiver_task:?}: {output}"
        );
    }
}
