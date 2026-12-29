//! Run three times each with --profile dev and --release, e.g.
//! cargo test --profile dev -p autosar-config-core --test it dbc_perf -- --ignored --nocapture.
//! Set DBC_SNAPSHOTS for output and DBC_SCRATCH to a fixed, absent directory
//! across runs (the absolute project path participates in preview revisions).
use super::Scratch;
use autosar_config_core::Workspace;
use autosar_config_core::dbc::{
    DbcChannelAdditionRequest, DbcChannelInput, DbcFindingCode, DbcProjectCreationRequest,
    DbcTextInput,
};
use std::{fmt::Write, fs, path::PathBuf, time::Instant};

fn network(counts: impl Iterator<Item = usize>) -> Vec<u8> {
    let mut dbc = String::from("VERSION \"\"\nBS_:\nBU_: Hub Sensor\n");
    let mut comments = String::new();
    let mut values = String::new();
    for (i, count) in counts.enumerate() {
        let id = 100 + i;
        let (tx, rx) = if i % 2 == 0 {
            ("Hub", "Sensor")
        } else {
            ("Sensor", "Hub")
        };
        writeln!(dbc, "BO_ {id} Packet{i}: 8 {tx}").unwrap();
        for j in 0..count {
            writeln!(
                dbc,
                " SG_ Data{i}_{j} : {}|4@1+ (1,0) [0|15] \"\" {rx}",
                j * 4
            )
            .unwrap();
        }
        writeln!(comments, "CM_ SG_ {id} Data{i}_0 \"State {i}\";").unwrap();
        writeln!(values, "VAL_ {id} Data{i}_0 0 \"Off\" 1 \"On\" ;").unwrap();
    }
    (dbc + &comments + &values).into_bytes()
}

fn base(frames: usize) -> (Scratch, Workspace) {
    let scratch = if let Some(dir) = std::env::var_os("DBC_SCRATCH") {
        fs::create_dir(&dir).unwrap();
        Scratch(dir.into())
    } else {
        Scratch::new()
    };
    let path = scratch.0.join("CAN0.dbc");
    fs::write(&path, network(std::iter::repeat_n(2, frames))).unwrap();
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: scratch.0.join("project").display().to_string(),
        name: "Hub".into(),
        ecu_node: "Hub".into(),
        channels: vec![DbcChannelInput {
            channel_name: "CAN0".into(),
            path: path.display().to_string(),
        }],
        encoding: None,
    })
    .unwrap();
    (
        scratch,
        Workspace::create_dbc_project_previewed(&preview).unwrap(),
    )
}

fn timed<T>(f: impl FnOnce() -> T) -> (T, f64) {
    let start = Instant::now();
    let result = f();
    (result, start.elapsed().as_secs_f64() * 1000.)
}

fn hashes(ws: &Workspace) -> Vec<String> {
    ws.project_projection("")
        .unwrap()
        .sources
        .into_iter()
        .map(|source| source.sha256)
        .collect()
}

#[test]
fn delta_preserves_metadata_and_skips_mux_without_mutating_on_cancel() {
    let (_scratch, mut ws) = base(2);
    let text = String::from_utf8(network([2, 2, 1].into_iter()))
        .unwrap()
        .replace(
            "CM_ SG_ 100",
            " SG_ Switch M : 8|4@1+ (1,0) [0|15] \"\" Sensor\nCM_ SG_ 100",
        );
    let input = DbcTextInput {
        channel_name: "CAN0".into(),
        file_name: "CAN0.dbc".into(),
        bytes: text.into_bytes(),
    };
    let before = hashes(&ws);
    let history = ws.history_state();
    let preview = ws
        .preview_dbc_delta_update_text("CAN0", &input, Some("Hub"))
        .unwrap();
    assert!(preview.can_apply, "{:?}", preview.conflicts);
    assert_eq!(preview.stats.added_signals, 1);
    assert!(
        preview
            .unsupported_items
            .iter()
            .any(|item| item.code == DbcFindingCode::MultiplexedSignal
                && item.message_name.as_deref() == Some("Packet2")
                && item.signal_name.as_deref() == Some("Switch"))
    );
    let xml = preview
        .files
        .iter()
        .find(|f| f.path.ends_with("extract.arxml"))
        .unwrap()
        .after
        .as_ref()
        .unwrap();
    assert!(xml.contains("State 2</SD>"));
    assert_eq!(xml.matches("GID=\"valueTable\"").count(), 3);
    assert!(!xml.contains("SwitchSignal"));
    assert_eq!(before, hashes(&ws));
    assert_eq!(history, ws.history_state());
    assert!(
        ws.apply_dbc_delta_update_text("CAN0", &input, Some("Hub"), "stale")
            .is_err()
    );
    assert_eq!(before, hashes(&ws));
    assert_eq!(history, ws.history_state());
    ws.apply_dbc_delta_update_text("CAN0", &input, Some("Hub"), &preview.revision)
        .unwrap();
    assert_eq!(ws.history_state().undo_depth, history.undo_depth + 1);
    ws.undo().unwrap();
    assert_eq!(before, hashes(&ws));
}

#[test]
#[ignore = "large synthetic DBC benchmark"]
fn import_stages() {
    for (case, frames, added, signals) in
        [("A", 24, 20, 75), ("B", 35, 33, 281), ("C", 30, 190, 380)]
    {
        let (_scratch, mut ws) = base(frames);
        let channel = if case == "C" { "CAN1" } else { "CAN0" };
        let existing = if case == "C" { 0 } else { frames };
        let counts = (0..added).map(|i| signals / added + usize::from(i < signals % added));
        let input = DbcTextInput {
            channel_name: channel.into(),
            file_name: format!("{channel}.dbc"),
            bytes: network(std::iter::repeat_n(2, existing).chain(counts)),
        };
        let before = hashes(&ws);
        let history = ws.history_state();
        let (preview, apply, p, a) = if case == "C" {
            let req = DbcChannelAdditionRequest {
                dbc_path: String::new(),
                channel_name: channel.into(),
                ecu_node: Some("Hub".into()),
                fd_enabled: None,
                nominal_bitrate: None,
                data_bitrate: None,
                encoding: None,
            };
            let (preview, p) =
                timed(|| ws.preview_dbc_channel_addition_text(&req, &input).unwrap());
            assert!(preview.can_apply, "{:?}", preview.findings);
            assert_eq!(before, hashes(&ws));
            assert_eq!(history, ws.history_state());
            let (stats, a) = timed(|| {
                ws.apply_dbc_channel_addition_text(&req, &input, &preview.revision)
                    .unwrap()
            });
            assert_eq!(stats.added_frames, 190);
            assert_eq!(stats.added_signals, 380);
            assert!(stats.remapped_count >= 30);
            (
                serde_json::to_vec(&preview).unwrap(),
                serde_json::to_vec(&stats).unwrap(),
                p,
                a,
            )
        } else {
            let (preview, p) = timed(|| {
                ws.preview_dbc_delta_update_text(channel, &input, Some("Hub"))
                    .unwrap()
            });
            assert!(preview.can_apply, "{:?}", preview.conflicts);
            assert_eq!(preview.stats.added_messages as usize, added);
            assert_eq!(preview.stats.added_signals as usize, signals);
            assert_eq!(before, hashes(&ws));
            assert_eq!(history, ws.history_state());
            let (stats, a) = timed(|| {
                ws.apply_dbc_delta_update_text(channel, &input, Some("Hub"), &preview.revision)
                    .unwrap()
            });
            (
                serde_json::to_vec(&preview).unwrap(),
                serde_json::to_vec(&stats).unwrap(),
                p,
                a,
            )
        };
        assert_eq!(ws.history_state().undo_depth, history.undo_depth + 1);
        let (projection, r) = timed(|| ws.project_projection("").unwrap());
        let (report, v) = timed(|| ws.validation_report().unwrap());
        println!("{case} {p:.3} {a:.3} {r:.3} {v:.3}");
        assert_eq!(report.summary.error_count, 0, "{:?}", report.summary);
        if let Some(root) = std::env::var_os("DBC_SNAPSHOTS") {
            let dir = PathBuf::from(root).join(case);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("preview.json"), preview).unwrap();
            fs::write(dir.join("apply.json"), apply).unwrap();
            fs::write(
                dir.join("projection.json"),
                serde_json::to_vec(&projection).unwrap(),
            )
            .unwrap();
            fs::write(
                dir.join("report.json"),
                serde_json::to_vec(&report).unwrap(),
            )
            .unwrap();
            for (i, s) in projection.sources.iter().enumerate() {
                fs::write(
                    dir.join(format!("{i}.arxml")),
                    ws.source_text(&s.source_id).unwrap(),
                )
                .unwrap();
            }
        }
    }
}
