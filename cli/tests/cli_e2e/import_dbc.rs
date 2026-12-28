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
