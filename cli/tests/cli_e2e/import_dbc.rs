use super::{BODY_DBC, autra_bin, temp_dir};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};

fn run(dir: &Path, args: &[&str], code: i32) -> Output {
    let out = Command::new(autra_bin())
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(code), "{args:?}: {out:?}");
    out
}

fn import(dir: &Path, args: &[&str], code: i32) -> Value {
    let mut command = vec!["import-dbc", "--json"];
    command.extend_from_slice(args);
    serde_json::from_slice(&run(dir, &command, code).stdout).unwrap()
}

fn snapshot(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut files = BTreeMap::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.extend(snapshot(&path));
        } else {
            files.insert(path.clone(), fs::read(path).unwrap());
        }
    }
    files
}

#[test]
fn check_is_read_only_and_reports_each_encoding() {
    let dir = temp_dir("dbc-check");
    fs::write(dir.join("Body.dbc"), BODY_DBC).unwrap();
    let comment = |bytes: &[u8]| [BODY_DBC.as_bytes(), b"CM_ BO_ 256 \"", bytes, b"\";\n"].concat();
    // 中文 in GB18030
    fs::write(dir.join("Other.dbc"), comment(b"\xd6\xd0\xce\xc4")).unwrap();
    let before = snapshot(&dir);
    let report = import(&dir, &["Body.dbc", "Other.dbc", "--check"], 0);
    assert_eq!(report["written"], false);
    assert_eq!(report["stats"]["frames"], 4);
    assert_eq!(report["stats"]["signals"], 4);
    assert_eq!(report["stats"]["channels"][0]["encoding"], "utf-8");
    assert_eq!(report["stats"]["channels"][1]["encoding"], "gb18030");
    assert!(report["diagnostics"].is_array());
    assert_eq!(report["files"], serde_json::json!([]));
    assert_eq!(snapshot(&dir), before);
    for (encoding, bytes) in [
        (
            "utf-8",
            [&b"\xef\xbb\xbf"[..], BODY_DBC.as_bytes()].concat(),
        ),
        (
            "utf-16le",
            "\u{feff}"
                .encode_utf16()
                .chain(BODY_DBC.encode_utf16())
                .flat_map(u16::to_le_bytes)
                .collect(),
        ),
        (
            "utf-16be",
            BODY_DBC.encode_utf16().flat_map(u16::to_be_bytes).collect(),
        ),
        ("windows-1252", comment(b"caf\xe9")),
    ] {
        fs::write(dir.join("Body.dbc"), bytes).unwrap();
        let report = import(&dir, &["Body.dbc", "--check"], 0);
        assert_eq!(report["stats"]["channels"][0]["encoding"], encoding);
    }
    let report = import(&dir, &["Other.dbc", "--check", "--encoding=cp1252"], 0);
    assert_eq!(report["stats"]["channels"][0]["encoding"], "windows-1252");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn invalid_input_and_usage_have_distinct_exit_codes() {
    let dir = temp_dir("dbc-invalid");
    fs::write(dir.join("Bad.dbc"), "broken DBC").unwrap();
    let report = import(&dir, &["Bad.dbc", "--check"], 1);
    assert_eq!(report["diagnostics"][0]["severity"], "error");
    assert_eq!(
        import(&dir, &["Missing.dbc", "--check"], 3)["written"],
        false
    );
    for (options, reason) in [
        (vec![], "exactly one"),
        (vec!["--check", "--out", "dir"], "exactly one"),
        (vec!["--out", "dir", "--project", "p"], "exactly one"),
        (vec!["--check", "--project", "p"], "exactly one"),
        (vec!["--out", "dir", "--write"], "--write"),
        (vec!["--check", "--write"], "--write"),
        (vec!["--check", "--encoding", "bad"], "--encoding"),
        (vec!["--project", "p", "two.dbc"], "one DBC"),
        (vec!["--out", "--json"], "--out"),
    ] {
        let mut args = vec!["import-dbc", "Bad.dbc"];
        args.extend(options);
        assert!(String::from_utf8_lossy(&run(&dir, &args, 2).stderr).contains(reason));
    }
    assert!(!dir.join("dir").exists());
    for args in [["help", "import-dbc"], ["import-dbc", "--help"]] {
        assert!(String::from_utf8_lossy(&run(&dir, &args, 0).stdout).contains("--encoding"));
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn create_generate_and_sync_only_on_write() {
    let dir = temp_dir("dbc-sync");
    fs::write(dir.join("Body.dbc"), BODY_DBC).unwrap();
    let report = import(
        &dir,
        &["Body.dbc", "--out", "project", "--ecu", "BodyEcu"],
        0,
    );
    assert_eq!(report["written"], true);
    let project = report["project"].as_str().unwrap();
    assert!(project.ends_with(".autra"));
    run(&dir, &["validate", project], 0);
    run(&dir, &["generate", project, "--out", "generated"], 0);
    assert!(dir.join("generated/CMakeLists.txt").is_file());
    let changed = format!(
        "{BODY_DBC}BO_ 768 Extra: 8 Sensor\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" BodyEcu\n"
    );
    fs::write(dir.join("Body.dbc"), changed).unwrap();
    let before = snapshot(&dir.join("project"));
    let mut args = vec!["Body.dbc", "--project", project, "--channel", "Body"];
    let preview = import(&dir, &args, 0);
    assert_eq!(preview["written"], false);
    assert_eq!(preview["stats"]["addedMessages"], 1);
    assert_eq!(snapshot(&dir.join("project")), before);
    args.push("--write");
    let applied = import(&dir, &args, 0);
    assert_eq!(applied["written"], true);
    assert_eq!(applied["stats"], preview["stats"]);
    assert_ne!(snapshot(&dir.join("project")), before);
    let after = import(&dir, &["Body.dbc", "--project", project], 0);
    assert_eq!(after["stats"]["addedMessages"], 0);
    run(&dir, &["validate", project], 0);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn new_channel_requires_explicit_write() {
    let dir = temp_dir("dbc-add");
    fs::write(dir.join("Body.dbc"), BODY_DBC).unwrap();
    let report = import(&dir, &["Body.dbc", "--out", "project"], 0);
    assert_eq!(report["stats"]["ecu"], "BodyEcu");
    let mut args = vec!["Body.dbc", "--project", "project", "--channel", "AuxBus"];
    let before = snapshot(&dir.join("project"));
    let preview = import(&dir, &args, 0);
    assert_eq!(preview["stats"]["newChannel"], true);
    assert_eq!(snapshot(&dir.join("project")), before);
    args.push("--write");
    assert_eq!(import(&dir, &args, 0)["written"], true);
    args.pop();
    assert!(import(&dir, &args, 0)["stats"]["newChannel"].is_null());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn multiple_channels_require_a_unique_target() {
    let dir = temp_dir("dbc-multi");
    fs::write(dir.join("Body.dbc"), BODY_DBC).unwrap();
    fs::write(
        dir.join("Other.dbc"),
        BODY_DBC
            .replace("Speed", "Temp")
            .replace("Status", "Health")
            .replace("State", "Flag"),
    )
    .unwrap();
    let duplicate = import(&dir, &["Body.dbc", "Body.dbc", "--check"], 1);
    assert_eq!(duplicate["diagnostics"][0]["code"], "duplicateChannelName");
    let created = import(&dir, &["Body.dbc", "Other.dbc", "--out", "project"], 0);
    assert_eq!(created["stats"]["channels"].as_array().unwrap().len(), 2);
    run(&dir, &["validate", "project"], 0);
    let before = snapshot(&dir.join("project"));
    let matched = import(&dir, &["Other.dbc", "--project", "project", "--write"], 0);
    assert_eq!(matched["stats"]["channel"], "Other");
    assert_eq!(matched["written"], false);
    fs::write(dir.join("Unknown.dbc"), BODY_DBC).unwrap();
    let ambiguous = import(&dir, &["Unknown.dbc", "--project", "project", "--write"], 2);
    assert!(
        ambiguous["diagnostics"][0]["message"]
            .as_str()
            .unwrap()
            .contains("--channel")
    );
    assert_eq!(snapshot(&dir.join("project")), before);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn auto_selection_skips_nodes_with_conflicting_frames() {
    let dir = temp_dir("dbc-select");
    let body = BODY_DBC.replace(
        "BU_: BodyEcu Sensor",
        "BU_: AReceiver ASender BodyEcu Sensor",
    );
    let dbc = format!(
        "{body}BO_ 768 Other: 1 ASender\n SG_ Overflow : 8|8@1+ (1,0) [0|255] \"\" AReceiver\n"
    );
    fs::write(dir.join("Body.dbc"), dbc).unwrap();
    let check = import(&dir, &["Body.dbc", "--check"], 1);
    assert!(
        check["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["code"] == "signalOutOfBounds" && d["signalName"] == "Overflow")
    );
    let created = import(&dir, &["Body.dbc", "--out", "project"], 0);
    assert_eq!(created["stats"]["ecu"], "BodyEcu");
    run(&dir, &["validate", created["project"].as_str().unwrap()], 0);

    fs::write(dir.join("Body.dbc"), BODY_DBC.replace("0|16", "64|16")).unwrap();
    let blocked = import(&dir, &["Body.dbc", "--out", "invalid"], 1);
    assert_eq!(blocked["written"], false);
    assert!(!dir.join("invalid").exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn project_name_is_sanitized_without_changing_the_dbc_node() {
    let dir = temp_dir("dbc-name");
    // Numeric names are accepted as receivers but not as BO_ transmitters.
    let rx_only = BODY_DBC.split_once("BO_ 512").unwrap().0;
    for (out, node, expected) in [
        ("numeric", "1Body".to_owned(), "Ecu_1Body".to_owned()),
        ("underscore", "_Body".to_owned(), "Ecu__Body".to_owned()),
        ("long", "A".repeat(129), "A".repeat(128)),
    ] {
        fs::write(dir.join("Body.dbc"), rx_only.replace("BodyEcu", &node)).unwrap();
        let mut args = vec!["Body.dbc", "--out", out];
        if node.starts_with('_') {
            args.extend(["--ecu", &node]);
        }
        let report = import(&dir, &args, 0);
        assert_eq!(report["stats"]["ecu"], node);
        let manifest = Path::new(report["project"].as_str().unwrap());
        assert!(manifest.ends_with(format!("{expected}.autra")));
        assert!(manifest.is_file());
        run(&dir, &["validate", out], 0);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn blocked_sync_reports_plain_reference_and_manifest_without_writing() {
    let dir = temp_dir("dbc-blocked");
    let dbc = dir.join("Body.dbc");
    fs::write(&dbc, BODY_DBC).unwrap();
    let created = import(&dir, &["Body.dbc", "--out", "project"], 0);
    let project = dir.join("project");
    let ecuc = project.join("ecuc.arxml");
    let mut xml = fs::read_to_string(&ecuc).unwrap();
    let config = xml
        .find("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet</DEFINITION-REF>")
        .unwrap();
    let index = xml[..config].rfind("<DEFINITION-REF").unwrap();
    xml.insert_str(
        index,
        r#"<ADMIN-DATA><SDGS><SDG GID="AutosarWorkbenchDtc">
        <SD GID="MonitorFrameRef">/Extract/StatusMsgFrame</SD>
    </SDG></SDGS></ADMIN-DATA>"#,
    );
    fs::write(ecuc, xml).unwrap();
    fs::write(dbc, BODY_DBC.split_once("BO_ 512").unwrap().0).unwrap();

    let before = snapshot(&project);
    let args = ["import-dbc", "Body.dbc", "--project", "project", "--write"];
    let output = run(&dir, &args, 1);
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert!(stdout.starts_with("DBC BLOCKED:"));
    assert!(stdout.contains("removedMessages=1"));
    assert!(stdout.contains(&format!(
        "Project: {}",
        created["project"].as_str().unwrap()
    )));
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .lines()
            .any(|line| line == "Reference: /Configuration/Dcm/Config")
    );
    let report = import(&dir, &args[1..], 1);
    assert_eq!(report["project"], created["project"]);
    assert_eq!(report["written"], false);
    let impact = &report["stats"]["referenceImpacts"][0];
    assert_eq!(impact["blocking"], true);
    assert_eq!(impact["targetPath"], "/Extract/StatusMsgFrame");
    assert_eq!(snapshot(&project), before);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn tx_only_self_received_and_placeholder_sources_validate_and_generate() {
    let dir = temp_dir("dbc-tx-only");
    for (index, receivers) in ["Sender,Vector__XXX", "Sender", "Vector__XXX"]
        .iter()
        .enumerate()
    {
        let dbc = format!(
            "VERSION \"\"\nBS_:\nBU_: Sender Vector__XXX\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" {receivers}\n"
        );
        fs::write(dir.join("Bus.dbc"), dbc).unwrap();
        for explicit in [false, true] {
            let out = format!("ecu{index}-{explicit}");
            let mut args = vec!["Bus.dbc", "--out", &out];
            if explicit {
                args.extend(["--ecu", "Sender"]);
            }
            let report = import(&dir, &args, 0);
            assert_eq!(report["stats"]["ecu"], "Sender");
            assert_eq!(report["stats"]["importedSignalCount"], 1);
            assert_eq!(report["stats"]["skippedSignalCount"], 0);
            let project = report["project"].as_str().unwrap();
            run(&dir, &["validate", project], 0);
            run(
                &dir,
                &[
                    "generate",
                    project,
                    "--out",
                    &format!("gen{index}-{explicit}"),
                    "--mode",
                    "config-only",
                ],
                0,
            );
            let extract = fs::read_to_string(dir.join(&out).join("extract.arxml")).unwrap();
            assert!(extract.contains("<COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>"));
        }
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn check_and_create_report_retained_and_skipped_signals_in_text_and_json() {
    let dir = temp_dir("dbc-skipped");
    let dbc = "VERSION \"\"\nBS_:\nBU_: Sender Receiver\nBO_ 321 Status: 16 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Receiver\n SG_ Wide : 8|64@1+ (1,0) [0|100] \"\" Receiver\n SG_ Mux M : 72|8@1+ (1,0) [0|255] \"\" Receiver\n SG_ Branch m1 : 80|8@1+ (1,0) [0|255] \"\" Receiver\n";
    fs::write(dir.join("Bus.dbc"), dbc).unwrap();
    for args in [vec!["Bus.dbc", "--check"], vec!["Bus.dbc", "--out", "json"]] {
        let report = import(&dir, &args, 0);
        assert_eq!(report["stats"]["signals"], 4);
        assert_eq!(report["stats"]["importedSignalCount"], 1);
        assert_eq!(report["stats"]["skippedSignalCount"], 3);
        for code in ["signalBitWidth", "multiplexedSignal"] {
            assert!(
                report["diagnostics"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|d| d["code"] == code)
            );
        }
    }
    for args in [
        vec!["import-dbc", "Bus.dbc", "--check"],
        vec!["import-dbc", "Bus.dbc", "--out", "text"],
    ] {
        let text = String::from_utf8(run(&dir, &args, 0).stdout).unwrap();
        assert!(text.contains("importedSignalCount=1"));
        assert!(text.contains("skippedSignalCount=3"));
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn large_candidate_set_keeps_regular_receiver_priority() {
    let dir = temp_dir("dbc-many-candidates");
    let mut dbc = String::from("VERSION \"\"\nBS_:\nBU_: ASender ZReceiver");
    for node in 0..128 {
        dbc.push_str(&format!(" Candidate{node:03}"));
    }
    dbc.push('\n');
    for id in 1..=256 {
        dbc.push_str(&format!(
            "BO_ {id} Frame{id}: 8 ASender\n SG_ Value{id} : 0|8@1+ (1,0) [0|255] \"\" ZReceiver\n"
        ));
    }
    fs::write(dir.join("Bus.dbc"), dbc).unwrap();
    let report = import(&dir, &["Bus.dbc", "--out", "ecu"], 0);
    assert_eq!(report["stats"]["ecu"], "ZReceiver");
    assert_eq!(report["stats"]["importedSignalCount"], 256);
    run(&dir, &["validate", report["project"].as_str().unwrap()], 0);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn additional_sender_can_create_when_all_receivers_are_senders() {
    let dir = temp_dir("dbc-additional-sender");
    fs::write(dir.join("Bus.dbc"), "VERSION \"\"\nBS_:\nBU_: Sender Extra\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Extra\nBO_TX_BU_ 321 : Sender,Extra;\n").unwrap();
    let report = import(&dir, &["Bus.dbc", "--out", "ecu"], 0);
    assert_eq!(report["stats"]["ecu"], "Extra");
    run(&dir, &["validate", report["project"].as_str().unwrap()], 0);
    run(
        &dir,
        &[
            "generate",
            report["project"].as_str().unwrap(),
            "--out",
            "gen",
            "--mode",
            "config-only",
        ],
        0,
    );
    fs::remove_dir_all(dir).unwrap();
}

const TX_ONLY_DBC: &str = "VERSION \"\"\nBS_:\nBU_: Sender Vector__XXX\nBO_ 321 Status: 8 Sender\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" Vector__XXX\n";

#[test]
#[cfg(unix)]
fn tx_only_config_only_rte_compiles_with_strict_c99() {
    let dir = temp_dir("dbc-tx-c99");
    fs::write(dir.join("Bus.dbc"), TX_ONLY_DBC).unwrap();
    let report = import(&dir, &["Bus.dbc", "--out", "ecu"], 0);
    run(
        &dir,
        &[
            "generate",
            report["project"].as_str().unwrap(),
            "--out",
            "gen",
            "--mode",
            "config-only",
        ],
        0,
    );
    compile_config_rte(&dir, "gen");
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
fn compile_config_rte(dir: &Path, output: &str) {
    let generated = dir.join(output);
    let mut compiler = Command::new(
        autosar_config_core::target::ExecutionSettings::from_environment()
            .unwrap()
            .compiler,
    );
    compiler.args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-c"]);
    // Generated RTE contracts take precedence over SDK fallback headers.
    compiler.arg("-I").arg(generated.join("generated/include"));
    let mut pending = vec![
        generated.clone(),
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../runtime"),
    ];
    let mut includes = Vec::new();
    while let Some(parent) = pending.pop() {
        for entry in fs::read_dir(parent).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                if path.file_name().unwrap() == "include" {
                    includes.push(path.clone());
                }
                pending.push(path);
            }
        }
    }
    includes.sort();
    for include in includes {
        compiler.arg("-I").arg(include);
    }
    let object = dir.join("Rte.o");
    let result = compiler
        .arg(generated.join("generated/src/Rte.c"))
        .arg("-o")
        .arg(&object)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(object.is_file());
}

#[test]
fn tx_only_delta_sync_updates_and_preserves_missing_rx_boundaries() {
    let dir = temp_dir("dbc-tx-sync");
    fs::write(dir.join("Bus.dbc"), TX_ONLY_DBC).unwrap();
    let created = import(&dir, &["Bus.dbc", "--out", "ecu"], 0);
    let project = created["project"].as_str().unwrap();
    let updated = format!(
        "{TX_ONLY_DBC}BO_ 322 Extra: 8 Sender\n SG_ Other : 0|8@1+ (1,0) [0|255] \"\" Vector__XXX\n"
    );
    fs::write(dir.join("Bus.dbc"), &updated).unwrap();
    let preview = import(&dir, &["Bus.dbc", "--project", project], 0);
    assert_eq!(preview["stats"]["addedMessages"], 1);
    let applied = import(&dir, &["Bus.dbc", "--project", project, "--write"], 0);
    assert_eq!(applied["written"], true);
    run(&dir, &["validate", project], 0);
    run(
        &dir,
        &["generate", project, "--out", "gen", "--mode", "config-only"],
        0,
    );
    // Cross-node receivers retain the existing Rx requirement; an empty input
    // must not silently clear the ECU's last mapped traffic either.
    for invalid in [
        updated.replace("Vector__XXX", "Peer"),
        "VERSION \"\"\nBS_:\nBU_: Sender\n".to_owned(),
    ] {
        fs::write(dir.join("Bus.dbc"), invalid).unwrap();
        let before = snapshot(&dir.join("ecu"));
        let blocked = import(&dir, &["Bus.dbc", "--project", project, "--write"], 1);
        assert_eq!(blocked["written"], false);
        assert!(
            blocked["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["code"] == "missingRxSignals" && d["channel"] == "Bus")
        );
        assert_eq!(snapshot(&dir.join("ecu")), before);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn channel_signal_totals_include_independent_messages() {
    let dir = temp_dir("dbc-channel-counts");
    let source = format!(
        "{TX_ONLY_DBC}BO_ 322 VECTOR__INDEPENDENT_SIG_MSG: 8 Vector__XXX\n SG_ Independent : 0|8@1+ (1,0) [0|255] \"\" Vector__XXX\n"
    );
    for bus in ["One.dbc", "Two.dbc"] {
        fs::write(dir.join(bus), &source).unwrap();
    }
    for mode in [vec!["--check"], vec!["--out", "ecu"]] {
        let mut args = vec!["One.dbc", "Two.dbc"];
        args.extend(mode);
        let report = import(&dir, &args, 0);
        assert_eq!(report["stats"]["signals"], 4);
        assert_eq!(report["stats"]["skippedSignalCount"], 2);
        let totals: Vec<_> = report["stats"]["channels"]
            .as_array()
            .unwrap()
            .iter()
            .map(|channel| channel["signals"].as_u64().unwrap())
            .collect();
        assert_eq!(totals, vec![2, 2]);
        assert_eq!(
            totals.iter().sum::<u64>(),
            report["stats"]["signals"].as_u64().unwrap()
        );
    }
    let text =
        String::from_utf8(run(&dir, &["import-dbc", "One.dbc", "--check"], 0).stdout).unwrap();
    assert!(
        text.lines()
            .any(|line| line.contains("channel=One") && line.contains("signals=2"))
    );
    fs::remove_dir_all(dir).unwrap();
}

fn validate_clean(dir: &Path, project: &str) {
    let output = run(dir, &["validate", project, "--format", "json"], 0);
    let report: super::ValidationReport = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report.summary.error_count, 0);
    assert_eq!(report.summary.warning_count, 0);
}

#[test]
fn channel_and_ecu_share_an_extract_name() {
    let dir = temp_dir("dbc-extract-names");
    let dbc = "VERSION \"\"\nBS_:\nBU_: Cabin Source\nBO_ 42 Reading: 1 Source\n SG_ Level : 0|8@1+ (1,0) [0|255] \"\" Cabin\n";
    fs::write(dir.join("Cabin.dbc"), dbc).unwrap();
    let check = import(&dir, &["Cabin.dbc", "--check"], 0);
    assert_eq!(check["stats"]["frames"], 1);
    let created = import(&dir, &["Cabin.dbc", "--out", "ecu"], 0);
    assert_eq!(created["stats"]["ecu"], "Cabin");
    assert_eq!(created["stats"]["importedSignalCount"], 1);
    let extract = fs::read_to_string(dir.join("ecu/extract.arxml")).unwrap();
    assert!(extract.contains("<SHORT-NAME>Cabin_2</SHORT-NAME>"));
    assert!(extract.contains("/Extract/Cabin_2/Channel/ReadingPduTrigger"));
    let ecuc = fs::read_to_string(dir.join("ecu/ecuc.arxml")).unwrap();
    assert!(ecuc.contains("/Extract/Cabin_2/Channel/ReadingTrigger"));
    validate_clean(&dir, "ecu");
    run(
        &dir,
        &[
            "generate",
            "ecu",
            "--mode",
            "config-only",
            "--out",
            "config",
        ],
        0,
    );
    #[cfg(unix)]
    compile_config_rte(&dir, "config");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn derived_and_truncated_names_remain_distinct_across_frames() {
    let dir = temp_dir("dbc-derived-names");
    let prefix = "Long".repeat(24);
    let mut dbc = String::from("VERSION \"\"\nBS_:\nBU_: Receiver Sender\n");
    for (index, (frame, signal)) in [
        ("Reading", "ReadingPdu"),
        ("ReadingSource", "Value"),
        ("ReadingPdu", "ValueSystem"),
        ("reading", "value"),
        ("Other", "Value"),
    ]
    .iter()
    .enumerate()
    {
        dbc.push_str(&format!("BO_ {} {frame}: 2 Sender\n SG_ {signal} : 0|8@1+ (1,0) [0|255] \"\" Receiver\n SG_ {prefix}{index} : 8|8@1+ (1,0) [0|255] \"\" Receiver\n", index + 1));
    }
    fs::write(dir.join("Bus.dbc"), dbc).unwrap();
    for out in ["first", "second"] {
        let created = import(&dir, &["Bus.dbc", "--out", out], 0);
        assert_eq!(created["stats"]["importedSignalCount"], 10);
        validate_clean(&dir, out);
    }
    assert_eq!(
        fs::read(dir.join("first/extract.arxml")).unwrap(),
        fs::read(dir.join("second/extract.arxml")).unwrap()
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn large_import_and_validate_retain_repeated_signal_names() {
    use std::time::Instant;
    let dir = temp_dir("dbc-scale");
    let mut dbc = String::from("VERSION \"\"\nBS_:\nBU_: Sender Receiver\n");
    for frame in 1..=250 {
        dbc.push_str(&format!("BO_ {frame} Sample{frame}: 8 Sender\n"));
        for byte in 0..8 {
            dbc.push_str(&format!(
                " SG_ Value{byte} : {}|8@1+ (1,0) [0|255] \"\" Receiver\n",
                byte * 8
            ));
        }
    }
    fs::write(dir.join("Scale.dbc"), dbc).unwrap();
    let start = Instant::now();
    let report = import(&dir, &["Scale.dbc", "--out", "ecu"], 0);
    let creation = start.elapsed();
    assert_eq!(report["stats"]["frames"], 250);
    assert_eq!(report["stats"]["importedSignalCount"], 2000);
    let start = Instant::now();
    validate_clean(&dir, "ecu");
    eprintln!(
        "250 frames / 2000 signals: import {creation:?}, validate {:?}",
        start.elapsed()
    );
    fs::remove_dir_all(dir).unwrap();
}
