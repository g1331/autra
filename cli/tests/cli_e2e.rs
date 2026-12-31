use autosar_config_core::arxml::diagnostics::DiagnosticChange;
use autosar_config_core::dbc::{DbcChannelInput, DbcProjectCreationRequest};
use autosar_config_core::ldf::{
    LdfEncodingRule, LdfImportOptions, LdfWorkspaceImportRequest, apply_ldf_workspace_import,
    parse_ldf_file, preview_ldf_import, preview_ldf_workspace_import,
};
use autosar_config_core::odx::{ODX_MODEL_VERSION, validate_odx_d_xml};
use autosar_config_core::report::{AUTRA_VERSION, ProjectInspectSummary, ValidationReport};
use autosar_config_core::{Workspace, decode_network_text};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

static E2E_SEQ: AtomicU64 = AtomicU64::new(0);

fn autra_bin() -> &'static str {
    env!("CARGO_BIN_EXE_autra")
}

fn temp_dir(label: &str) -> PathBuf {
    let seq = E2E_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "autra-cli-e2e-{label}-{}-{seq}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(target_os = "linux")]
#[path = "cli_e2e/can_loopback.rs"]
mod can_loopback;

#[path = "cli_e2e/import_dbc.rs"]
mod import_dbc;

const BODY_DBC: &str = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;

fn create_dbc_project(dir: &Path, name: &str, init_app: bool) -> (PathBuf, Workspace) {
    fs::create_dir_all(dir).unwrap();
    let dbc_path = dir.join("body.dbc");
    fs::write(&dbc_path, BODY_DBC).unwrap();

    let project_dir = dir.join("project");
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: name.to_owned(),
        ecu_node: "BodyEcu".to_owned(),
        channels: vec![DbcChannelInput {
            channel_name: "MainCan".to_owned(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
        encoding: None,
    })
    .unwrap();
    let mut workspace = Workspace::create_dbc_project_previewed(&preview).unwrap();
    if init_app {
        let app_preview = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&app_preview)
            .unwrap();
    }
    let manifest = workspace.project_manifest_path().unwrap().to_path_buf();
    (manifest, workspace)
}

#[test]
fn cli_validate_matches_core_api_across_text_json_sarif_and_html() {
    let dir = temp_dir("validate-clean");
    let (manifest, workspace) = create_dbc_project(&dir, "CliCleanEcu", false);
    let expected = workspace.validation_report().unwrap();

    // 1. JSON to stdout matches core API exactly.
    let json_out = Command::new(autra_bin())
        .args(["validate", manifest.to_str().unwrap(), "--format", "json"])
        .output()
        .unwrap();
    assert_eq!(
        json_out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&json_out.stderr)
    );
    let cli_report: ValidationReport = serde_json::from_slice(&json_out.stdout).unwrap();
    assert_eq!(cli_report, expected);

    // 2. SARIF 2.1.0 written to file via --report.
    let sarif_path = dir.join("out/validation.sarif");
    let sarif_out = Command::new(autra_bin())
        .args([
            "validate",
            manifest.to_str().unwrap(),
            "--format",
            "sarif",
            "--report",
            sarif_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(sarif_out.status.code(), Some(0));
    let sarif_val: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&sarif_path).unwrap()).unwrap();
    assert_eq!(sarif_val["version"], "2.1.0");
    assert_eq!(
        sarif_val["$schema"],
        "https://json.schemastore.org/sarif-2.1.0.json"
    );
    assert_eq!(sarif_val["runs"][0]["tool"]["driver"]["name"], "Autra");
    assert_eq!(
        sarif_val["runs"][0]["tool"]["driver"]["version"],
        AUTRA_VERSION
    );
    assert_eq!(
        sarif_val["runs"][0]["artifacts"].as_array().unwrap().len(),
        expected.inputs.len()
    );

    // 3. Self-contained HTML written to file via --report (format inferred from .html).
    let html_path = dir.join("out/validation.html");
    let html_out = Command::new(autra_bin())
        .args([
            "validate",
            manifest.to_str().unwrap(),
            "--report",
            html_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(html_out.status.code(), Some(0));
    let html_text = fs::read_to_string(&html_path).unwrap();
    assert!(html_text.starts_with("<!DOCTYPE html>"));
    assert!(html_text.contains("CliCleanEcu"));
    assert!(html_text.contains("PASS"));
    assert!(!html_text.contains("<script"));
    assert!(!html_text.contains("http://"));
    assert!(!html_text.contains("https://"));

    // 4. Default text format exits 0.
    let text_out = Command::new(autra_bin())
        .args(["validate", manifest.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(text_out.status.code(), Some(0));
    let stdout = String::from_utf8_lossy(&text_out.stdout);
    assert!(stdout.contains("Verdict: PASS"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_validate_returns_deterministic_nonzero_on_errors_and_escapes_html_xss() {
    let dir = temp_dir("validate-broken");
    let broken_arxml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Ecuc</SHORT-NAME>
      <ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Com</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Com</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ComConfig</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig</DEFINITION-REF>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE>
                  <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu</DEFINITION-REF>
                  <VALUE-REF DEST="I-SIGNAL-I-PDU">/Missing/&lt;img src=x onerror=alert(1)&gt;</VALUE-REF>
                </ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#;
    let arxml_path = dir.join("Broken.arxml");
    fs::write(&arxml_path, broken_arxml).unwrap();

    let sarif_path = dir.join("broken.sarif");
    let sarif_out = Command::new(autra_bin())
        .args([
            "validate",
            arxml_path.to_str().unwrap(),
            "--format",
            "sarif",
            "--report",
            sarif_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(sarif_out.status.code(), Some(1));
    let sarif_val: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&sarif_path).unwrap()).unwrap();
    let results = sarif_val["runs"][0]["results"].as_array().unwrap();
    assert!(!results.is_empty());
    assert!(results.iter().any(|r| {
        r["level"] == "error"
            && r["ruleId"].as_str().is_some_and(|s| !s.is_empty())
            && r["message"]["text"].as_str().is_some_and(|s| !s.is_empty())
            && !r["locations"].as_array().unwrap().is_empty()
    }));

    let html_path = dir.join("broken.html");
    let html_out = Command::new(autra_bin())
        .args([
            "validate",
            arxml_path.to_str().unwrap(),
            "--format",
            "html",
            "--report",
            html_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(html_out.status.code(), Some(1));
    let html_text = fs::read_to_string(&html_path).unwrap();
    assert!(html_text.contains("FAIL"));
    assert!(!html_text.contains("<img src=x"));
    assert!(html_text.contains("&lt;img src=x onerror=alert(1)&gt;"));

    // Missing project file returns deterministic load failure exit code 3.
    let missing_out = Command::new(autra_bin())
        .args(["validate", dir.join("nonexistent.autra").to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(missing_out.status.code(), Some(3));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_generate_supports_standalone_and_config_only_modes() {
    let dir = temp_dir("generate");
    let (manifest_no_app, _ws_no_app) =
        create_dbc_project(&dir.join("no-app"), "CliGenNoApp", false);
    let (manifest, _workspace) = create_dbc_project(&dir.join("with-app"), "CliGenEcu", true);

    // 1. --mode config-only succeeds even without initialized application/*.c and emits pure GenData.
    let config_only_dir = dir.join("out-config-only");
    let config_only = Command::new(autra_bin())
        .args([
            "generate",
            manifest_no_app.to_str().unwrap(),
            "--out",
            config_only_dir.to_str().unwrap(),
            "--mode",
            "config-only",
        ])
        .output()
        .unwrap();
    assert_eq!(
        config_only.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&config_only.stderr)
    );
    assert!(config_only_dir.join("CMakeLists.txt").is_file());
    assert!(config_only_dir.join("README.md").is_file());
    assert!(
        config_only_dir
            .join(autosar_config_core::integration::GENDATA_MANIFEST_PATH)
            .is_file()
    );
    assert!(
        config_only_dir
            .join(autosar_config_core::integration::INTEGRATION_PATH)
            .is_file()
    );
    assert!(config_only_dir.join("meta/contract.json").is_file());
    assert!(
        config_only_dir
            .join("generated/os/include/Os_Cfg.h")
            .is_file()
    );
    assert!(
        config_only_dir
            .join("generated/platform/include/ComStack_Cfg.h")
            .is_file()
    );
    assert!(!config_only_dir.join("generated/include/Os_Cfg.h").exists());
    assert!(
        !config_only_dir
            .join("generated/include/ComStack_Cfg.h")
            .exists()
    );
    assert!(
        config_only_dir
            .join("generated/include/CanIf_Cfg.h")
            .is_file()
    );
    assert!(
        config_only_dir
            .join("generated/src/CanIf_PBcfg.c")
            .is_file()
    );
    assert!(config_only_dir.join("generated/src/Rte.c").is_file());
    assert!(config_only_dir.join("generated/src/SchM_Main.c").is_file());
    assert!(
        config_only_dir
            .join("generated/descriptions/Os_Arti.arxml")
            .is_file()
    );
    assert!(config_only_dir.join("generated/templates").is_dir());
    // Strictly zero host simulation / FreeRTOS / bundled runtime artifacts.
    for forbidden in [
        "kernel",
        "integration",
        "bsw",
        "mcal",
        "os",
        "common",
        "app",
        "target.json",
        ".clangd",
        "generated/src/Ecu_Config.c",
        "generated/src/Ecu_RuntimeConfig.c",
        "generated/src/Ecu_Execution.c",
        "generated/src/Det_Callouts.c",
        "generated/src/Os_Arti.c",
        "generated/include/Ecu_Config.h",
        "generated/include/Ecu_TargetConfig.h",
        "generated/include/Ecu_HostBridge_MemMap.h",
    ] {
        assert!(
            !config_only_dir.join(forbidden).exists(),
            "config-only output must not contain {forbidden}"
        );
    }

    // 2. --mode standalone and --mode standalone-virtual-ecu generate full offline C99 delivery.
    for (flag, name) in [
        ("standalone", "out-standalone"),
        ("standalone-virtual-ecu", "out-standalone-full"),
    ] {
        let standalone_dir = dir.join(name);
        let generated = Command::new(autra_bin())
            .args([
                "generate",
                manifest.to_str().unwrap(),
                "--out",
                standalone_dir.to_str().unwrap(),
                "--mode",
                flag,
            ])
            .output()
            .unwrap();
        assert_eq!(
            generated.status.code(),
            Some(0),
            "flag={flag} stderr: {}",
            String::from_utf8_lossy(&generated.stderr)
        );
        assert!(standalone_dir.join("CMakeLists.txt").is_file());
        assert!(standalone_dir.join("target.json").is_file());
        assert!(standalone_dir.join("kernel").is_dir());
        assert!(standalone_dir.join("integration").is_dir());
        assert!(
            standalone_dir
                .join(autosar_config_core::integration::INTEGRATION_PATH)
                .is_file()
        );
        assert!(standalone_dir.join("generated/include").is_dir());
        assert!(standalone_dir.join("generated/src").is_dir());
    }

    // 3. Omitting --mode honors delivery.mode from the .autra project manifest.
    let mut raw: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_no_app).unwrap()).unwrap();
    raw["delivery"] = serde_json::json!({ "mode": "config-only" });
    fs::write(&manifest_no_app, serde_json::to_vec_pretty(&raw).unwrap()).unwrap();
    let manifest_default_dir = dir.join("out-manifest-config-only");
    let inherited = Command::new(autra_bin())
        .args([
            "generate",
            manifest_no_app.to_str().unwrap(),
            "--out",
            manifest_default_dir.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        inherited.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&inherited.stderr)
    );
    assert!(
        manifest_default_dir
            .join(autosar_config_core::integration::GENDATA_MANIFEST_PATH)
            .is_file()
    );
    assert!(!manifest_default_dir.join("kernel").exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_export_dbc_and_inspect_json_match_core_api() {
    let dir = temp_dir("dbc-inspect");
    let (manifest, workspace) = create_dbc_project(&dir, "CliInspectEcu", false);

    // 1. export-dbc matches core export_dbc_to_directory.
    let cli_dbc_dir = dir.join("cli-dbc");
    let core_dbc_dir = dir.join("core-dbc");
    let export_out = Command::new(autra_bin())
        .args([
            "export-dbc",
            manifest.to_str().unwrap(),
            "--out",
            cli_dbc_dir.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        export_out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&export_out.stderr)
    );
    let core_report = workspace.export_dbc_to_directory(&core_dbc_dir).unwrap();
    assert_eq!(core_report.files.len(), 1);
    let file_name = Path::new(&core_report.files[0].path)
        .file_name()
        .unwrap()
        .to_os_string();
    assert_eq!(
        fs::read_to_string(cli_dbc_dir.join(&file_name)).unwrap(),
        fs::read_to_string(core_dbc_dir.join(&file_name)).unwrap()
    );

    // 2. inspect --json matches core inspect_summary exactly.
    let inspect_out = Command::new(autra_bin())
        .args(["inspect", manifest.to_str().unwrap(), "--json"])
        .output()
        .unwrap();
    assert_eq!(
        inspect_out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&inspect_out.stderr)
    );
    let cli_summary: ProjectInspectSummary = serde_json::from_slice(&inspect_out.stdout).unwrap();
    let core_summary = workspace.inspect_summary().unwrap();
    assert_eq!(cli_summary, core_summary);
    assert_eq!(cli_summary.autra_version, AUTRA_VERSION);
    assert_eq!(cli_summary.communication.channel_count, 1);
    assert_eq!(cli_summary.communication.frame_count, 2);
    assert_eq!(cli_summary.communication.signal_count, 2);
    assert!(cli_summary.diagnostics.passed);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_help_version_and_argument_errors() {
    let version = Command::new(autra_bin()).arg("--version").output().unwrap();
    assert_eq!(version.status.code(), Some(0));
    assert_eq!(
        String::from_utf8_lossy(&version.stdout).trim(),
        format!("autra {AUTRA_VERSION}")
    );

    let help = Command::new(autra_bin()).arg("--help").output().unwrap();
    assert_eq!(help.status.code(), Some(0));
    let help_text = String::from_utf8_lossy(&help.stdout);
    assert!(help_text.contains("validate"));
    assert!(help_text.contains("generate"));
    assert!(help_text.contains("export-dbc"));
    assert!(help_text.contains("export-odx"));
    assert!(help_text.contains("inspect"));
    assert!(help_text.contains("bridge"));
    assert!(help_text.contains("replay"));

    let bridge_help = Command::new(autra_bin())
        .args(["bridge", "--help"])
        .output()
        .unwrap();
    assert_eq!(bridge_help.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&bridge_help.stdout).contains("bridge <project>"));

    let replay_help = Command::new(autra_bin())
        .args(["replay", "--help"])
        .output()
        .unwrap();
    assert_eq!(replay_help.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&replay_help.stdout).contains("replay <project> --trace"));

    let odx_help = Command::new(autra_bin())
        .args(["export-odx", "--help"])
        .output()
        .unwrap();
    assert_eq!(odx_help.status.code(), Some(0));
    assert!(
        String::from_utf8_lossy(&odx_help.stdout).contains("export-odx <project> --out <path>")
    );

    let bad_flag = Command::new(autra_bin())
        .args(["validate", "demo.autra", "--unknown-flag"])
        .output()
        .unwrap();
    assert_eq!(bad_flag.status.code(), Some(2));
}

#[test]
fn cli_export_odx_roundtrip_mutation_sync_and_rejects_no_diagnostics() {
    let dir = temp_dir("export-odx");
    let project_dir = dir.join("project");
    let mut workspace = Workspace::create(&project_dir, "CliOdxEcu").unwrap();
    let manifest = workspace.project_manifest_path().unwrap().to_path_buf();

    // 1. Export baseline ODX-D via CLI and confirm byte-for-byte match with core API.
    let odx_v1 = dir.join("out/v1.odx-d");
    let out1 = Command::new(autra_bin())
        .args([
            "export-odx",
            manifest.to_str().unwrap(),
            "--out",
            odx_v1.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        out1.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out1.stderr)
    );
    let xml_v1 = fs::read_to_string(&odx_v1).unwrap();
    let core_v1 = workspace.export_odx_d().unwrap();
    assert_eq!(xml_v1, core_v1.xml);
    let report_v1 = validate_odx_d_xml(&xml_v1).unwrap();
    assert_eq!(report_v1.model_version, ODX_MODEL_VERSION);
    assert!(report_v1.dtc_codes.is_empty());

    // 2. Mutate workspace DID + Dem DTC, save, re-export via CLI, verify deterministic update.
    let did_req: DiagnosticChange = serde_json::from_str(
        r#"{"did":{"name":"SerialNumber","id":"0xF18C","length":8,"writable":true}}"#,
    )
    .unwrap();
    let dtc_req: DiagnosticChange =
        serde_json::from_str(r#"{"event":{"name":"SensorSupplyFault","dtc":"0x00C123"}}"#).unwrap();
    workspace.apply_diagnostic_change(&did_req, None).unwrap();
    workspace.apply_diagnostic_change(&dtc_req, None).unwrap();
    workspace.save().unwrap();

    let odx_v2 = dir.join("out/v2.odx-d");
    let out2 = Command::new(autra_bin())
        .args([
            "export-odx",
            manifest.to_str().unwrap(),
            "--out",
            odx_v2.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        out2.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out2.stderr)
    );
    let xml_v2 = fs::read_to_string(&odx_v2).unwrap();
    assert_ne!(xml_v1, xml_v2);
    let report_v2 = validate_odx_d_xml(&xml_v2).unwrap();
    assert!(
        report_v2
            .service_short_names
            .contains(&"ReadDID_F18C_SerialNumber".to_owned())
    );
    assert!(
        report_v2
            .service_short_names
            .contains(&"WriteDID_F18C_SerialNumber".to_owned())
    );
    assert_eq!(report_v2.dtc_codes, vec![0x00c123]);

    // 3. Project without Dcm/Dem must fail with non-zero exit code and write no file.
    let bare_arxml = dir.join("no_diag.arxml");
    fs::write(
        &bare_arxml,
        r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Ecuc</SHORT-NAME>
      <ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Com</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Com</DEFINITION-REF>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#,
    )
    .unwrap();
    let odx_none = dir.join("out/none.odx-d");
    let out_none = Command::new(autra_bin())
        .args([
            "export-odx",
            bare_arxml.to_str().unwrap(),
            "--out",
            odx_none.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(out_none.status.code(), Some(3));
    assert!(!odx_none.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_generate_with_app_tests_opt_in_and_config_only_conflict() {
    let dir = temp_dir("app-tests");
    let (manifest, _workspace) = create_dbc_project(&dir.join("proj"), "CliAppTests", true);

    // 1. Default standalone generate emits zero test scaffold.
    let default_out = dir.join("out-default");
    let default_run = Command::new(autra_bin())
        .args([
            "generate",
            manifest.to_str().unwrap(),
            "--out",
            default_out.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        default_run.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&default_run.stderr)
    );
    assert!(!default_out.join("generated/test_mocks").exists());
    assert!(!default_out.join("app/tests").exists());

    // 2. Explicit --with-app-tests generates Mock_Rte + Unity + app/tests/test_app_example.c.
    let tests_out = dir.join("out-with-tests");
    let with_tests = Command::new(autra_bin())
        .args([
            "generate",
            manifest.to_str().unwrap(),
            "--out",
            tests_out.to_str().unwrap(),
            "--with-app-tests",
        ])
        .output()
        .unwrap();
    assert_eq!(
        with_tests.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&with_tests.stderr)
    );
    assert!(tests_out.join("generated/test_mocks/Mock_Rte.h").is_file());
    assert!(tests_out.join("generated/test_mocks/Mock_Rte.c").is_file());
    assert!(tests_out.join("generated/test_mocks/unity.h").is_file());
    assert!(tests_out.join("generated/test_mocks/unity.c").is_file());
    assert!(
        tests_out
            .join("generated/test_mocks/UNITY_LICENSE.txt")
            .is_file()
    );
    assert!(tests_out.join("app/tests/test_app_example.c").is_file());

    // 3. Explicit --mode config-only --with-app-tests returns clear conflict error (exit 2).
    let conflict_out = dir.join("out-conflict");
    let conflict = Command::new(autra_bin())
        .args([
            "generate",
            manifest.to_str().unwrap(),
            "--out",
            conflict_out.to_str().unwrap(),
            "--mode",
            "config-only",
            "--with-app-tests",
        ])
        .output()
        .unwrap();
    assert_eq!(conflict.status.code(), Some(2));
    let stderr = String::from_utf8_lossy(&conflict.stderr);
    assert!(stderr.contains("--with-app-tests"), "stderr: {stderr}");
    assert!(!conflict_out.exists());

    // 4. Manifest delivery.mode = config-only + CLI --with-app-tests also fails cleanly.
    let mut manifest_json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    manifest_json["delivery"] = serde_json::json!({ "mode": "config-only" });
    fs::write(
        &manifest,
        serde_json::to_vec_pretty(&manifest_json).unwrap(),
    )
    .unwrap();
    let manifest_conflict = Command::new(autra_bin())
        .args([
            "generate",
            manifest.to_str().unwrap(),
            "--out",
            conflict_out.to_str().unwrap(),
            "--with-app-tests",
        ])
        .output()
        .unwrap();
    assert_eq!(manifest_conflict.status.code(), Some(2));
    assert!(!conflict_out.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn cli_replay_and_bridge_execute_against_mock_ecu_binary() {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpStream;
    use std::os::unix::fs::PermissionsExt;
    use std::process::Stdio;
    use std::time::Duration;

    let dir = temp_dir("bridge-replay");
    let (manifest, _workspace) = create_dbc_project(&dir.join("proj"), "CliBridgeEcu", true);

    // Minimal HostBatchV2 mock ECU binary that echoes Rx frames (ID + 0x100) on COMMIT.
    let mock_bin = dir.join("mock_ecu.py");
    let mock_script = r#"#!/usr/bin/env python3
import sys

print("READY HostBatchV2", flush=True)
batch = 0
seq = 0
epoch = 0
pending_rx = []

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    parts = line.split()
    cmd = parts[0]
    if cmd == "PROTOCOL":
        print("PROTOCOL_OK HostBatchV2", flush=True)
    elif cmd == "BEGIN":
        epoch = int(parts[1])
        pending_rx = []
    elif cmd == "RX":
        pending_rx.append(parts)
    elif cmd == "MODE":
        pass
    elif cmd == "COMMIT":
        batch += 1
        for rx in pending_rx:
            ch = int(rx[1])
            fmt = rx[2]
            fd = int(rx[3])
            cid = int(rx[4])
            dlc = int(rx[5])
            data = rx[6]
            seq += 1
            tx_id = cid + 0x100
            print(f"OUT epoch={epoch} sequence={seq} ticket={seq} pdu=0 channel={ch} format={fmt} fd={fd} id={tx_id} length={dlc} data={data}", flush=True)
        seq += 1
        print(f"COMMIT_OK batch={batch} epoch={epoch} sequence={seq} input_first=1 inputs={len(pending_rx)} status=0 input_status=0 transport_status=0 transport_epoch=0 transport_count=0", flush=True)
"#;
    fs::write(&mock_bin, mock_script).unwrap();
    let mut perms = fs::metadata(&mock_bin).unwrap().permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&mock_bin, perms).unwrap();

    // 1. Segmented replay (> 1200 ms total span -> forces >= 3 batches under 500 ms cap).
    let asc_path = dir.join("drive.asc");
    let asc_content = "\
date Mon Jan 01 00:00:00.000 am 2026
base hex  timestamps absolute
Begin Triggerblock Mon Jan 01 00:00:00.000 am 2026
   0.000000 1  100             Rx   d 8 11 22 33 44 55 66 77 88
   0.600000 1  100             Rx   d 8 01 02 03 04 05 06 07 08
   1.350000 1  100             Rx   d 8 AA BB CC DD EE FF 00 11
End TriggerBlock
";
    fs::write(&asc_path, asc_content).unwrap();
    let out_jsonl = dir.join("replay_tx.jsonl");

    let replay_out = Command::new(autra_bin())
        .args([
            "replay",
            manifest.to_str().unwrap(),
            "--trace",
            asc_path.to_str().unwrap(),
            "--out",
            out_jsonl.to_str().unwrap(),
            "--json",
            "--binary",
            mock_bin.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        replay_out.status.code(),
        Some(0),
        "replay stderr: {}",
        String::from_utf8_lossy(&replay_out.stderr)
    );
    let summary: serde_json::Value = serde_json::from_slice(&replay_out.stdout).unwrap();
    assert_eq!(summary["format"], "asc");
    assert_eq!(summary["totalFrames"], 3);
    assert_eq!(summary["dispatchedFrames"], 3);
    assert!(summary["segmentsExecuted"].as_u64().unwrap() >= 3);
    assert_eq!(summary["txFrames"], 3);

    let captured = fs::read_to_string(&out_jsonl).unwrap();
    let lines: Vec<&str> = captured.lines().collect();
    assert_eq!(lines.len(), 3);
    let first_tx: serde_json::Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(first_tx["can_id"], 0x200);
    assert_eq!(first_tx["data"], "1122334455667788");

    // 2. Live free-running TCP/JSONL bridge with bidirectional frame round-trip.
    let mut child = Command::new(autra_bin())
        .args([
            "bridge",
            manifest.to_str().unwrap(),
            "--tcp",
            "127.0.0.1:0",
            "--tick-ms",
            "10",
            "--duration-ms",
            "900",
            "--binary",
            mock_bin.to_str().unwrap(),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    let mut stdout_reader = BufReader::new(child.stdout.take().unwrap());
    let mut ready_line = String::new();
    stdout_reader.read_line(&mut ready_line).unwrap();
    assert!(
        ready_line.contains("Virtual bus bridge running (tcp-jsonl) on "),
        "unexpected bridge banner: {ready_line}"
    );
    let endpoint = ready_line
        .split(" on ")
        .nth(1)
        .unwrap()
        .split(' ')
        .next()
        .unwrap()
        .to_owned();

    let stream = TcpStream::connect(&endpoint).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let mut writer = stream.try_clone().unwrap();
    let mut reader = BufReader::new(stream);

    // The mock emits only a hello and one TX frame. Only their clocks vary.
    fn expect_message(reader: &mut impl BufRead, prefix: &str, suffix: &str) {
        const MAX_FRAME_BYTES: u64 = 512;
        let mut line = String::new();
        reader.take(MAX_FRAME_BYTES).read_line(&mut line).unwrap();
        let clock = line
            .strip_suffix('\n')
            .and_then(|body| body.strip_prefix(prefix))
            .and_then(|rest| rest.strip_suffix(suffix))
            .unwrap_or_else(|| panic!("unexpected or incomplete bridge message: {line:?}"));
        assert_eq!(clock.parse::<u64>().unwrap().to_string(), clock);
    }

    expect_message(
        &mut reader,
        r#"{"type":"hello","protocol":"autra-vbus-v1","channel":0,"tick_ms":10,"ecu_epoch_ms":"#,
        "}",
    );

    // Inject CAN frame 0x100 -> mock echoes 0x200.
    writeln!(
        writer,
        r#"{{"type":"frame","channel":0,"can_id":256,"extended":false,"fd":false,"data":"DEADBEEF"}}"#
    )
    .unwrap();
    writer.flush().unwrap();

    expect_message(
        &mut reader,
        r#"{"type":"frame","direction":"tx","timestamp_ms":"#,
        r#","channel":0,"can_id":512,"extended":false,"fd":false,"brs":false,"dlc":4,"data":"deadbeef"}"#,
    );
    drop(reader);
    drop(writer);

    let output = child.wait_with_output().unwrap();
    assert_eq!(
        output.status.code(),
        Some(0),
        "bridge stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_sdk_check_probes_mock_sdk_reports_missing_headers_and_verifies_build() {
    let dir = temp_dir("sdk-check");
    let (manifest, _ws) = create_dbc_project(&dir, "CliSdkEcu", false);

    let sdk_dir = dir.join("mock-sdk");
    fs::create_dir_all(sdk_dir.join("include")).unwrap();
    fs::create_dir_all(sdk_dir.join("mcal/Can/include")).unwrap();
    fs::create_dir_all(sdk_dir.join("startup")).unwrap();
    fs::create_dir_all(sdk_dir.join("linker")).unwrap();
    fs::write(
        sdk_dir.join("include/Platform_Types.h"),
        r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>
#define PLATFORM_AR_RELEASE_MAJOR_VERSION 4U
#define PLATFORM_AR_RELEASE_MINOR_VERSION 10U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U
#define CPU_TYPE_32 32u
#define CPU_TYPE CPU_TYPE_32
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST
#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif
typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/Compiler.h"),
        "#ifndef COMPILER_H\n#define COMPILER_H\n#define AUTOMATIC\n#endif\n",
    )
    .unwrap();
    fs::write(
        sdk_dir.join("mcal/Can/include/Can.h"),
        r#"#ifndef CAN_H
#define CAN_H
#include "Can_Version.h"
#include "Can_GeneralTypes.h"
#include "Std_Types.h"
#include "MemMap_Version.h"
typedef struct { uint8 controller_count; } Can_ConfigType;
#define CAN_START_SEC_CODE
#include "Can_MemMap.h"
CAN_CODE void Can_Init(const Can_ConfigType *Config);
#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("startup/startup_mock.c"),
        "void Reset_Handler(void) {}\n",
    )
    .unwrap();
    fs::write(
        sdk_dir.join("linker/linker.ld"),
        "MEMORY { FLASH (rx) : ORIGIN = 0x0, LENGTH = 1M }\n",
    )
    .unwrap();

    // 1. JSON probe succeeds (exit 0) and lists startup/linker/include dirs.
    let ok_json = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        ok_json.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&ok_json.stderr)
    );
    let parsed: serde_json::Value = serde_json::from_slice(&ok_json.stdout).unwrap();
    assert_eq!(parsed["schema"], "autra-external-sdk-probe-v1");
    assert_eq!(parsed["readyForConfigOnlyBuild"], true);
    assert_eq!(
        parsed["startupFiles"],
        serde_json::json!(["startup/startup_mock.c"])
    );
    assert_eq!(
        parsed["linkerScripts"],
        serde_json::json!(["linker/linker.ld"])
    );

    // 2. Text probe succeeds (exit 0) and prints boundary notice.
    let ok_text = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(ok_text.status.code(), Some(0));
    let stdout = String::from_utf8_lossy(&ok_text.stdout);
    assert!(stdout.contains("Readiness: READY"));
    assert!(stdout.contains("Boundary:"));

    // 3. Removing Can.h returns exit code 1 with exact missingRequiredHeaders.
    fs::remove_file(sdk_dir.join("mcal/Can/include/Can.h")).unwrap();
    let missing = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(1));
    let missing_json: serde_json::Value = serde_json::from_slice(&missing.stdout).unwrap();
    assert_eq!(missing_json["readyForConfigOnlyBuild"], false);
    assert_eq!(
        missing_json["missingRequiredHeaders"],
        serde_json::json!(["Can.h"])
    );

    // 4. Non-existent SDK directory returns exit code 3.
    let bad_dir = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            dir.join("missing-dir").to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(bad_dir.status.code(), Some(3));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_sdk_check_requires_m4_lin_mcal_header_after_ldf_import() {
    let dir = temp_dir("sdk-check-m4-lin");
    let (manifest, mut ws) = create_dbc_project(&dir, "CliLinSdkEcu", false);

    let ldf_path = dir.join("body.ldf");
    fs::write(
        &ldf_path,
        r#"LIN_description_file;
LIN_protocol_version = "2.2";
LIN_language_version = "2.2";
LIN_speed = 19.2 kbps;
Channel_name = "LinBody";

Nodes {
  Master: BodyMaster, 10 ms, 0.5 ms;
  Slaves: DoorSlave;
}

Signals {
  DoorCmd: 8, 0, BodyMaster, DoorSlave;
  DoorState: 8, 0, DoorSlave, BodyMaster;
}

Frames {
  DoorCmdFrame: 1, BodyMaster, 1 {
    DoorCmd, 0;
  }
  DoorStateFrame: 2, DoorSlave, 1 {
    DoorState, 0;
  }
}

Schedule_tables {
  MainTable {
    DoorCmdFrame delay 20 ms;
    DoorStateFrame delay 20 ms;
  }
}
"#,
    )
    .unwrap();

    let req = LdfWorkspaceImportRequest {
        ldf_path: ldf_path.to_string_lossy().into_owned(),
        channel_name: None,
        package_name: None,
        lin_channel_id: None,
        include_trcv: false,
        trcv_channel_id: None,
        mcu_clock_ref: None,
        comm_channel_ref: None,
        ecuc_pdu_collection_path: None,
        allow_partial_import: false,
    };
    let preview = preview_ldf_workspace_import(&ws, &req).expect("preview LDF workspace import");
    assert!(preview.can_apply, "blockers={:?}", preview.blockers);
    apply_ldf_workspace_import(&mut ws, &req, &preview.revision)
        .expect("apply LDF workspace import");
    ws.save().expect("save workspace with LIN stack");

    let sdk_dir = dir.join("mock-sdk");
    fs::create_dir_all(sdk_dir.join("include")).unwrap();
    fs::create_dir_all(sdk_dir.join("mcal/Can/include")).unwrap();
    fs::create_dir_all(sdk_dir.join("mcal/Lin/include")).unwrap();
    fs::write(
        sdk_dir.join("include/Platform_Types.h"),
        "#ifndef PLATFORM_TYPES_H\n#define PLATFORM_TYPES_H\n#endif\n",
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/Compiler.h"),
        "#ifndef COMPILER_H\n#define COMPILER_H\n#endif\n",
    )
    .unwrap();
    fs::write(
        sdk_dir.join("mcal/Can/include/Can.h"),
        "#ifndef CAN_H\n#define CAN_H\n#endif\n",
    )
    .unwrap();

    // 1. Missing Lin.h must fail with exit code 1 and report Lin.h in missingRequiredHeaders.
    let missing_lin = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        missing_lin.status.code(),
        Some(1),
        "expected exit 1 when Lin.h is missing, stdout: {}\nstderr: {}",
        String::from_utf8_lossy(&missing_lin.stdout),
        String::from_utf8_lossy(&missing_lin.stderr)
    );
    let missing_json: serde_json::Value = serde_json::from_slice(&missing_lin.stdout).unwrap();
    assert_eq!(missing_json["readyForConfigOnlyBuild"], false);
    assert_eq!(
        missing_json["missingRequiredHeaders"],
        serde_json::json!(["Lin.h"])
    );
    let enabled = missing_json["enabledModules"].as_array().unwrap();
    for expected in ["Lin", "LinIf", "LinSM", "LSduR"] {
        assert!(
            enabled.iter().any(|item| item == expected),
            "expected {expected} in enabledModules: {enabled:?}"
        );
    }

    // 2. Adding Lin.h makes sdk-check pass (exit 0) and lists Lin.h as required & found.
    fs::write(
        sdk_dir.join("mcal/Lin/include/Lin.h"),
        "#ifndef LIN_H\n#define LIN_H\n#endif\n",
    )
    .unwrap();
    let ready = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        ready.status.code(),
        Some(0),
        "expected exit 0 after adding Lin.h, stdout: {}\nstderr: {}",
        String::from_utf8_lossy(&ready.stdout),
        String::from_utf8_lossy(&ready.stderr)
    );
    let ready_json: serde_json::Value = serde_json::from_slice(&ready.stdout).unwrap();
    assert_eq!(ready_json["readyForConfigOnlyBuild"], true);
    assert_eq!(ready_json["missingRequiredHeaders"], serde_json::json!([]));
    assert!(
        ready_json["cmakeIntegrationSnippet"]
            .as_str()
            .unwrap()
            .contains(r#"include("${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")"#)
    );
    assert!(
        ready_json["requiredHeaders"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["header"] == "Lin.h"
                && item["required"] == true
                && item["found"] == true)
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_sdk_check_verifies_conflict_header_r21_11_external_sdk_and_rejects_version_conflicts() {
    let dir = temp_dir("sdk-check-r47-conflict");
    let (manifest, _ws) = create_dbc_project(&dir, "CliR47SdkEcu", false);

    let sdk_dir = dir.join("mock-r47-sdk");
    fs::create_dir_all(sdk_dir.join("include")).unwrap();
    fs::create_dir_all(sdk_dir.join("mcal/Can/include")).unwrap();
    fs::create_dir_all(sdk_dir.join("os/include")).unwrap();

    fs::write(
        sdk_dir.join("include/Platform_Types.h"),
        r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>
#define PLATFORM_AR_RELEASE_MAJOR_VERSION 4U
#define PLATFORM_AR_RELEASE_MINOR_VERSION 7U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U
#define CPU_TYPE_32 32u
#define CPU_TYPE CPU_TYPE_32
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST
#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif
typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/Compiler.h"),
        r#"#ifndef COMPILER_H
#define COMPILER_H
#define COMPILER_AR_RELEASE_MAJOR_VERSION 4U
#define COMPILER_AR_RELEASE_MINOR_VERSION 7U
#define AUTOMATIC
#define TYPEDEF
#define STATIC static
#define INLINE inline
#define LOCAL_INLINE static inline
#define FUNC(rettype, memclass) rettype
#define P2VAR(ptrtype, memclass, ptrclass) ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass) const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass) ptrtype * const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype * const
#define CONST(consttype, memclass) const consttype
#define VAR(vartype, memclass) vartype
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/Std_Types.h"),
        r#"#ifndef STD_TYPES_H
#define STD_TYPES_H
#include "Platform_Types.h"
#include "Compiler.h"
#define STD_AR_RELEASE_MAJOR_VERSION 4U
#define STD_AR_RELEASE_MINOR_VERSION 7U
#define STD_AR_RELEASE_REVISION_VERSION 0U
#define NULL_PTR ((void *)0)
#define E_OK 0x00u
#define E_NOT_OK 0x01u
#define STD_HIGH 0x01u
#define STD_LOW 0x00u
#define STD_ACTIVE 0x01u
#define STD_IDLE 0x00u
#define STD_ON 0x01u
#define STD_OFF 0x00u
typedef uint8 Std_ReturnType;
#ifndef STATUSTYPEDEFINED
#define STATUSTYPEDEFINED
typedef uint8 StatusType;
#endif
typedef struct {
    uint16 vendorID;
    uint16 moduleID;
    uint8 sw_major_version;
    uint8 sw_minor_version;
    uint8 sw_patch_version;
} Std_VersionInfoType;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/ComStack_Cfg.h"),
        r#"#ifndef COMSTACK_CFG_H
#define COMSTACK_CFG_H
#include "Platform_Types.h"
#define MOCK_CLI_COMSTACK_CFG_LOADED 1U
typedef uint16 PduIdType;
typedef uint32 PduLengthType;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("include/ComStack_Types.h"),
        r#"#ifndef COMSTACK_TYPES_H
#define COMSTACK_TYPES_H
#include "Std_Types.h"
#include "ComStack_Cfg.h"
#define COMTYPE_AR_RELEASE_MAJOR_VERSION 4U
#define COMTYPE_AR_RELEASE_MINOR_VERSION 7U
#define COMTYPE_AR_RELEASE_REVISION_VERSION 0U
typedef struct {
    uint8 *SduDataPtr;
    uint8 *MetaDataPtr;
    PduLengthType SduLength;
} PduInfoType;
typedef enum { BUFREQ_OK = 0, BUFREQ_E_NOT_OK = 1, BUFREQ_E_BUSY = 2, BUFREQ_E_OVFL = 3 } BufReq_ReturnType;
typedef enum { TP_DATACONF = 0, TP_DATARETRY = 1, TP_CONFPENDING = 2 } TpDataStateType;
typedef struct { TpDataStateType TpDataState; PduLengthType TxTpDataCnt; } RetryInfoType;
typedef uint16 PNCHandleType;
typedef uint8 NetworkHandleType;
typedef uint16 CbkHandleIdType;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("mcal/Can/include/Can_GeneralTypes.h"),
        r#"#ifndef CAN_GENERALTYPES_H
#define CAN_GENERALTYPES_H
#include "ComStack_Types.h"
#define CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION 4U
#define CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION 7U
#define CAN_GENERALTYPES_AR_RELEASE_REVISION_VERSION 0U
#define CAN_BUSY 0x02U
#define CAN_E_DATALOST 0x01U
typedef uint32 Can_IdType;
typedef uint16 Can_HwHandleType;
typedef struct { Can_IdType CanId; Can_HwHandleType Hoh; uint8 ControllerId; } Can_HwType;
typedef struct { PduIdType swPduHandle; uint8 length; Can_IdType id; uint8 *sdu; } Can_PduType;
typedef enum { CAN_CS_UNINIT = 0, CAN_CS_STARTED = 1, CAN_CS_STOPPED = 2, CAN_CS_SLEEP = 3 } Can_ControllerStateType;
typedef enum { CAN_ERRORSTATE_ACTIVE = 0, CAN_ERRORSTATE_PASSIVE = 1, CAN_ERRORSTATE_BUSOFF = 2 } Can_ErrorStateType;
typedef enum {
    CANTRCV_TRCVMODE_NORMAL = 0x00,
    CANTRCV_TRCVMODE_SLEEP = 0x01,
    CANTRCV_TRCVMODE_STANDBY = 0x02
} CanTrcv_TrcvModeType;
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("mcal/Can/include/Can_Cfg.h"),
        r#"#ifndef CAN_CFG_H
#define CAN_CFG_H
#include "Std_Types.h"
#define CAN_AR_RELEASE_MAJOR_VERSION 4U
#define CAN_AR_RELEASE_MINOR_VERSION 7U
#define CAN_AR_RELEASE_REVISION_VERSION 0U
#define MOCK_CLI_CAN_CFG_LOADED 1U
#define CanConf_CanController_Controller 0U
#define CanConf_CanHardwareObject_Transmit 0U
#define CanConf_CanHardwareObject_Receive 1U
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("os/include/Os_cfg.h"),
        "#ifndef MOCK_CLI_OS_CFG_H\n#define MOCK_CLI_OS_CFG_H\n#define MOCK_CLI_OS_CFG_LOADED 1U\n#endif\n",
    )
    .unwrap();
    fs::write(
        sdk_dir.join("os/include/Os.h"),
        r#"#ifndef MOCK_CLI_OS_H
#define MOCK_CLI_OS_H
#include "Std_Types.h"
#include "Os_cfg.h"
#define OS_AR_RELEASE_MAJOR_VERSION 4U
#define OS_AR_RELEASE_MINOR_VERSION 7U
#define OS_AR_RELEASE_REVISION_VERSION 0U
typedef uint16 TaskType;
typedef uint32 EventMaskType;
typedef uint32 CounterType;
typedef uint32 TickType;
typedef TickType *TickRefType;
StatusType SetEvent(TaskType TaskID, EventMaskType Mask);
void SuspendAllInterrupts(void);
void ResumeAllInterrupts(void);
#endif
"#,
    )
    .unwrap();
    fs::write(
        sdk_dir.join("mcal/Can/include/Can.h"),
        r#"#ifndef CAN_H
#define CAN_H
#include "Can_GeneralTypes.h"
#include "Can_Cfg.h"
#include "ComStack_Cfg.h"
#include "Os.h"
#define CAN_AR_RELEASE_MAJOR_VERSION 4U
#define CAN_AR_RELEASE_MINOR_VERSION 7U
#define CAN_AR_RELEASE_REVISION_VERSION 0U
#if !defined(MOCK_CLI_CAN_CFG_LOADED)
#error "Autra fallback Can_Cfg.h hijacked external SDK Can_Cfg.h"
#endif
#if !defined(MOCK_CLI_COMSTACK_CFG_LOADED)
#error "Autra fallback ComStack_Cfg.h hijacked external SDK ComStack_Cfg.h"
#endif
#if !defined(MOCK_CLI_OS_CFG_LOADED)
#error "Autra fallback Os_Cfg.h hijacked external SDK Os_Cfg.h"
#endif
typedef char cli_assert_pdu_len_32[(sizeof(PduLengthType) == 4U) ? 1 : -1];
typedef struct { uint8 controller_count; } Can_ConfigType;
void Can_Init(const Can_ConfigType *Config);
Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
#endif
"#,
    )
    .unwrap();

    // 1. Auto-detected R21-11 (4.7) + conflict-header isolation passes real --verify-build.
    let verified = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
            "--verify-build",
        ])
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&verified.stdout);
    let stderr = String::from_utf8_lossy(&verified.stderr);
    assert_eq!(
        verified.status.code(),
        Some(0),
        "expected sdk-check --verify-build exit 0:\nstdout:\n{stdout}\nstderr:\n{stderr}"
    );
    let payload: serde_json::Value = serde_json::from_slice(&verified.stdout).unwrap();
    assert_eq!(payload["probe"]["readyForConfigOnlyBuild"], true);
    assert_eq!(payload["probe"]["detectedAutosarRelease"], "4.7");
    assert!(payload["probe"]["autosarReleaseDiagnostic"].is_null());
    let snippet = payload["probe"]["cmakeIntegrationSnippet"]
        .as_str()
        .unwrap();
    assert!(snippet.contains(r#"set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)"#));
    assert!(snippet.contains(r#"set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)"#));
    assert!(snippet.contains(r#"set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)"#));
    assert!(snippet.contains(r#"set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)"#));
    assert_eq!(payload["build"]["passed"], true);
    assert_eq!(payload["build"]["stage"], "passed");
    assert!(payload["build"]["compiledUnits"].as_u64().unwrap() > 0);

    // 2. Explicit --external-mcal-ar-minor 10 enforces strict R24-11 and rejects 4.7 at build stage.
    let strict_override = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--external-mcal-ar-minor",
            "10",
            "--json",
            "--verify-build",
        ])
        .output()
        .unwrap();
    assert_eq!(strict_override.status.code(), Some(1));
    let strict_payload: serde_json::Value =
        serde_json::from_slice(&strict_override.stdout).unwrap();
    assert_eq!(strict_payload["build"]["passed"], false);
    assert_eq!(strict_payload["build"]["stage"], "build");

    // 3. Conflicting versions (4.4 in Std_Types.h + 4.7 in Can.h) fail at probe stage with exit 1.
    let std_types = sdk_dir.join("include/Std_Types.h");
    let mixed_std = fs::read_to_string(&std_types).unwrap().replace(
        "#define STD_AR_RELEASE_MINOR_VERSION 7U",
        "#define STD_AR_RELEASE_MINOR_VERSION 4U",
    );
    fs::write(&std_types, mixed_std).unwrap();
    let conflict = Command::new(autra_bin())
        .args([
            "sdk-check",
            manifest.to_str().unwrap(),
            "--sdk-dir",
            sdk_dir.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(conflict.status.code(), Some(1));
    let conflict_json: serde_json::Value = serde_json::from_slice(&conflict.stdout).unwrap();
    assert_eq!(conflict_json["readyForConfigOnlyBuild"], false);
    assert!(conflict_json["detectedAutosarRelease"].is_null());
    let diag = conflict_json["autosarReleaseDiagnostic"].as_str().unwrap();
    assert!(diag.contains("Conflicting") && diag.contains("4.4") && diag.contains("4.7"));

    let _ = fs::remove_dir_all(&dir);
}

fn build_ldf_bytes(
    header_comment: &[u8],
    logical_zero_desc: &[u8],
    logical_one_desc: &[u8],
    temp_unit: &[u8],
    delay_unit: &[u8],
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(header_comment);
    out.extend_from_slice(
        br#"LIN_description_file;
LIN_protocol_version = "2.2";
LIN_language_version = "2.2";
LIN_speed = 19.2 kbps;
Channel_name = "LinBody";

Nodes {
  Master: BodyMaster, 10 ms, 0.5 ms;
  Slaves: MirrorSlave;
}

Signals {
  MirrorCmd: 8, 0, BodyMaster, MirrorSlave;
  MirrorTemp: 8, 0, MirrorSlave, BodyMaster;
}

Frames {
  MirrorCmdFrame: 1, BodyMaster, 1 {
    MirrorCmd, 0;
  }
  MirrorTempFrame: 2, MirrorSlave, 1 {
    MirrorTemp, 0;
  }
}

Schedule_tables {
  MainTable {
    MirrorCmdFrame delay 20 ms;
    MirrorTempFrame delay 20 ms;
  }
}

Signal_encoding_types {
  MirrorStateEnc {
    logical_value, 0, ""#,
    );
    out.extend_from_slice(logical_zero_desc);
    out.extend_from_slice(
        br#"";
    logical_value, 1, ""#,
    );
    out.extend_from_slice(logical_one_desc);
    out.extend_from_slice(
        br#"";
  }
  SensorUnitEnc {
    physical_value, 0, 255, 0.5, -40, ""#,
    );
    out.extend_from_slice(temp_unit);
    out.extend_from_slice(
        br#"";
    physical_value, 0, 100, 1, 0, ""#,
    );
    out.extend_from_slice(delay_unit);
    out.extend_from_slice(
        br#"";
  }
}

Signal_representation {
  MirrorStateEnc: MirrorCmd;
  SensorUnitEnc: MirrorTemp;
}
"#,
    );
    out
}

#[test]
fn cli_import_ldf_supports_gb18030_preview_and_write() {
    let dir = temp_dir("import-ldf-gb18030");
    let (manifest, ws) = create_dbc_project(&dir.join("proj"), "CliLdfGb18030Ecu", false);

    // Raw GB18030 bytes (invalid UTF-8):
    //   comment: "// 车身后视镜控制\n"
    //   logical 0: "已折叠"
    //   logical 1: "已展开"
    //   temp_unit: "电机转速𠀀" (includes 4-byte GB18030 code point)
    let gb18030_bytes = build_ldf_bytes(
        b"// \xb3\xb5\xc9\xed\xba\xf3\xca\xd3\xbe\xb5\xbf\xd8\xd6\xc6\n",
        b"\xd2\xd1\xd5\xdb\xb5\xfe",
        b"\xd2\xd1\xd5\xb9\xbf\xaa",
        b"\xb5\xe7\xbb\xfa\xd7\xaa\xcb\xd9\x95\x32\x82\x36",
        b"ms",
    );
    assert!(
        std::str::from_utf8(&gb18030_bytes).is_err(),
        "fixture must be non-UTF-8 GB18030"
    );

    let ldf_path = dir.join("body_gb18030.ldf");
    fs::write(&ldf_path, &gb18030_bytes).unwrap();

    // Shared core decoder and parse_ldf_file preserve the GB18030 text losslessly.
    let decoded = decode_network_text(&gb18030_bytes);
    assert!(decoded.starts_with("// 车身后视镜控制\n"));
    let parsed = parse_ldf_file(&ldf_path).unwrap();
    assert!(matches!(
        &parsed.signal_encodings[0].rules[0],
        LdfEncodingRule::Logical {
            description: Some(text),
            ..
        } if text == "已折叠"
    ));
    assert!(matches!(
        &parsed.signal_encodings[0].rules[1],
        LdfEncodingRule::Logical {
            description: Some(text),
            ..
        } if text == "已展开"
    ));
    assert!(matches!(
        &parsed.signal_encodings[1].rules[0],
        LdfEncodingRule::Physical {
            unit: Some(text),
            ..
        } if text == "电机转速𠀀"
    ));

    // Matches desktop workspace LDF preview on the same file.
    let desktop_preview = preview_ldf_workspace_import(
        &ws,
        &LdfWorkspaceImportRequest {
            ldf_path: ldf_path.to_string_lossy().into_owned(),
            include_trcv: false,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(desktop_preview.source_lines[0], "// 车身后视镜控制");
    assert_eq!(desktop_preview.stats.in_file_frame_count, 2);
    assert_eq!(desktop_preview.stats.in_file_signal_count, 2);

    // 1. Standalone --check --json succeeds and matches core preview_ldf_import.
    let check_out = Command::new(autra_bin())
        .args([
            "import-ldf",
            ldf_path.to_str().unwrap(),
            "--check",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        check_out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&check_out.stderr)
    );
    let check_json: serde_json::Value = serde_json::from_slice(&check_out.stdout).unwrap();
    let expected_preview = preview_ldf_import(&decoded, &LdfImportOptions::default()).unwrap();
    assert_eq!(check_json["written"], false);
    assert_eq!(check_json["stats"]["channelName"], "LinBody");
    assert_eq!(check_json["stats"]["protocolVersion"], "2.2");
    assert_eq!(check_json["stats"]["speedBps"], 19200);
    assert_eq!(check_json["stats"]["frameCount"], 2);
    assert_eq!(check_json["stats"]["signalCount"], 2);
    assert_eq!(check_json["stats"]["scheduleTableCount"], 1);
    assert_eq!(
        check_json["files"][0]["after"].as_str().unwrap(),
        expected_preview.generated_arxml
    );

    // 2. --out <dir> --write writes ARXML cleanly without modifying source LDF bytes.
    let out_dir = dir.join("out-gb18030");
    let write_out = Command::new(autra_bin())
        .args([
            "import-ldf",
            ldf_path.to_str().unwrap(),
            "--out",
            out_dir.to_str().unwrap(),
            "--write",
        ])
        .output()
        .unwrap();
    assert_eq!(
        write_out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&write_out.stderr)
    );
    assert!(String::from_utf8_lossy(&write_out.stdout).contains("LDF WROTE:"));
    let out_file = out_dir.join(&expected_preview.files[0].path);
    assert_eq!(
        fs::read_to_string(&out_file).unwrap(),
        expected_preview.generated_arxml
    );
    assert_eq!(fs::read(&ldf_path).unwrap(), gb18030_bytes);

    // 3. --project <manifest> --check --json previews without writing; --write persists to project.
    let proj_check = Command::new(autra_bin())
        .args([
            "import-ldf",
            ldf_path.to_str().unwrap(),
            "--project",
            manifest.to_str().unwrap(),
            "--check",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        proj_check.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&proj_check.stderr)
    );
    let proj_check_json: serde_json::Value = serde_json::from_slice(&proj_check.stdout).unwrap();
    assert_eq!(proj_check_json["written"], false);
    let proj_lin_file = manifest
        .parent()
        .unwrap()
        .join(&expected_preview.files[0].path);
    assert!(!proj_lin_file.exists());

    let proj_write = Command::new(autra_bin())
        .args([
            "import-ldf",
            ldf_path.to_str().unwrap(),
            "--project",
            manifest.to_str().unwrap(),
            "--write",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        proj_write.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&proj_write.stderr)
    );
    let proj_write_json: serde_json::Value = serde_json::from_slice(&proj_write.stdout).unwrap();
    assert_eq!(proj_write_json["written"], true);
    assert_eq!(
        fs::read_to_string(&proj_lin_file).unwrap(),
        proj_check_json["files"][0]["after"].as_str().unwrap()
    );

    // 4. Syntax error after GB18030 comments returns exit 1 (parse error), not exit 3 (UTF-8 IO error).
    let mut bad_gb18030 = b"// \xb3\xb5\xc9\xed\xba\xf3\xca\xd3\xbe\xb5\xbf\xd8\xd6\xc6\n".to_vec();
    bad_gb18030.extend_from_slice(b"LIN_description_file;\nLIN_speed = 999 kbps;\n");
    let bad_path = dir.join("bad_gb18030.ldf");
    fs::write(&bad_path, &bad_gb18030).unwrap();
    let bad_out = Command::new(autra_bin())
        .args(["import-ldf", bad_path.to_str().unwrap(), "--check"])
        .output()
        .unwrap();
    assert_eq!(bad_out.status.code(), Some(1));
    let bad_stderr = String::from_utf8_lossy(&bad_out.stderr);
    assert!(
        bad_stderr.contains("LDF_INVALID_SPEED"),
        "stderr: {bad_stderr}"
    );
    assert!(bad_stderr.contains("line 3"), "stderr: {bad_stderr}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_import_ldf_supports_windows_1252_and_utf8_bom_preview_and_write() {
    let dir = temp_dir("import-ldf-cp1252");
    let (manifest, ws) = create_dbc_project(&dir.join("proj"), "CliLdfCp1252Ecu", false);

    // Case A: Isolated Windows-1252 unit symbols (°C = 0xB0 'C', µs = 0xB5 's').
    let cp1252_units_bytes = build_ldf_bytes(
        b"// Sensor unit \xb0C, timeout \xb5s\n",
        b"Off",
        b"On",
        b"\xb0C",
        b"\xb5s",
    );
    assert!(std::str::from_utf8(&cp1252_units_bytes).is_err());
    let units_path = dir.join("units_cp1252.ldf");
    fs::write(&units_path, &cp1252_units_bytes).unwrap();

    let parsed_units = parse_ldf_file(&units_path).unwrap();
    assert!(matches!(
        &parsed_units.signal_encodings[1].rules[0],
        LdfEncodingRule::Physical {
            unit: Some(text),
            ..
        } if text == "°C"
    ));
    assert!(matches!(
        &parsed_units.signal_encodings[1].rules[1],
        LdfEncodingRule::Physical {
            unit: Some(text),
            ..
        } if text == "µs"
    ));

    // Preview (--check --json) and implicit write (--out <dir>) both succeed.
    let units_check = Command::new(autra_bin())
        .args([
            "import-ldf",
            units_path.to_str().unwrap(),
            "--check",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        units_check.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&units_check.stderr)
    );
    let units_check_json: serde_json::Value = serde_json::from_slice(&units_check.stdout).unwrap();
    assert_eq!(units_check_json["written"], false);
    assert_eq!(units_check_json["stats"]["channelName"], "LinBody");
    assert_eq!(units_check_json["stats"]["frameCount"], 2);

    let units_out_dir = dir.join("out-cp1252-units");
    let units_write = Command::new(autra_bin())
        .args([
            "import-ldf",
            units_path.to_str().unwrap(),
            "--out",
            units_out_dir.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert_eq!(
        units_write.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&units_write.stderr)
    );
    let units_arxml = units_out_dir.join(units_check_json["files"][0]["path"].as_str().unwrap());
    assert_eq!(
        fs::read_to_string(&units_arxml).unwrap(),
        units_check_json["files"][0]["after"].as_str().unwrap()
    );
    assert_eq!(fs::read(&units_path).unwrap(), cp1252_units_bytes);

    // Case B: Windows-1252 Latin-1 accented comment + description ("Activé") + units (°C / µs).
    let cp1252_latin_bytes = build_ldf_bytes(
        b"// Temp\xe9rature moteur (\xb0C) - d\xe9lai \xb5s - relais command\xe9\n",
        b"Arr\xeat",
        b"Activ\xe9",
        b"\xb0C",
        b"\xb5s",
    );
    assert!(std::str::from_utf8(&cp1252_latin_bytes).is_err());
    let latin_path = dir.join("latin_cp1252.ldf");
    fs::write(&latin_path, &cp1252_latin_bytes).unwrap();

    let parsed_latin = parse_ldf_file(&latin_path).unwrap();
    assert!(matches!(
        &parsed_latin.signal_encodings[0].rules[1],
        LdfEncodingRule::Logical {
            description: Some(text),
            ..
        } if text == "Activé"
    ));
    let desktop_latin = preview_ldf_workspace_import(
        &ws,
        &LdfWorkspaceImportRequest {
            ldf_path: latin_path.to_string_lossy().into_owned(),
            include_trcv: false,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        desktop_latin.source_lines[0],
        "// Température moteur (°C) - délai µs - relais commandé"
    );

    let latin_write = Command::new(autra_bin())
        .args([
            "import-ldf",
            latin_path.to_str().unwrap(),
            "--project",
            manifest.to_str().unwrap(),
            "--write",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        latin_write.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&latin_write.stderr)
    );
    let latin_json: serde_json::Value = serde_json::from_slice(&latin_write.stdout).unwrap();
    assert_eq!(latin_json["written"], true);
    assert_eq!(latin_json["stats"]["frameCount"], 2);
    let proj_lin_file = manifest
        .parent()
        .unwrap()
        .join(latin_json["files"][0]["path"].as_str().unwrap());
    assert_eq!(
        fs::read_to_string(&proj_lin_file).unwrap(),
        latin_json["files"][0]["after"].as_str().unwrap()
    );

    // Case C: UTF-8 with BOM succeeds cleanly.
    let mut bom_bytes = vec![0xEF, 0xBB, 0xBF];
    bom_bytes.extend_from_slice(&build_ldf_bytes(
        "// UTF-8 BOM °C / 后视镜\n".as_bytes(),
        "已折叠".as_bytes(),
        "Activé".as_bytes(),
        "°C".as_bytes(),
        "µs".as_bytes(),
    ));
    let bom_path = dir.join("utf8_bom.ldf");
    fs::write(&bom_path, &bom_bytes).unwrap();
    let bom_check = Command::new(autra_bin())
        .args([
            "import-ldf",
            bom_path.to_str().unwrap(),
            "--check",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(
        bom_check.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&bom_check.stderr)
    );
    let bom_json: serde_json::Value = serde_json::from_slice(&bom_check.stdout).unwrap();
    assert_eq!(bom_json["written"], false);
    assert_eq!(bom_json["stats"]["frameCount"], 2);

    // Missing LDF file still returns deterministic runtime exit code 3.
    let missing = Command::new(autra_bin())
        .args([
            "import-ldf",
            dir.join("missing.ldf").to_str().unwrap(),
            "--check",
        ])
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(3));
    assert!(String::from_utf8_lossy(&missing.stderr).contains("failed to read LDF"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_import_ldf_rejects_conflicting_destinations() {
    let dir = temp_dir("ldf-destinations");
    let (manifest, _) = create_dbc_project(&dir.join("proj"), "CliLdfEcu", false);
    let input = dir.join("bus.ldf");
    fs::write(&input, build_ldf_bytes(b"", b"On", b"Off", b"rpm", b"ms")).unwrap();
    let out = dir.join("standalone");
    let result = Command::new(autra_bin())
        .arg("import-ldf")
        .arg(input)
        .arg("--project")
        .arg(manifest)
        .arg("--out")
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(2));
    let error = String::from_utf8(result.stderr).unwrap();
    assert!(error.contains("--project") && error.contains("--out"));
    assert!(!out.exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn cli_import_ldf_rejects_unwritable_directory_as_io_error() {
    let dir = temp_dir("ldf-io");
    let input = dir.join("bus.ldf");
    fs::write(&input, build_ldf_bytes(b"", b"On", b"Off", b"rpm", b"ms")).unwrap();
    let result = Command::new(autra_bin())
        .arg("import-ldf")
        .arg(&input)
        .arg("--out")
        .arg(&input)
        .arg("--json")
        .output()
        .unwrap();
    let error: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(error["code"], "LDF_IO_ERROR");
    assert_eq!(result.status.code(), Some(3));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn cli_validate_writes_relative_reports_only_under_safe_parents() {
    let dir = temp_dir("relative-reports");
    let (manifest, workspace) = create_dbc_project(&dir, "RelativeReports", false);
    let cwd = dir.join("working");
    fs::create_dir(&cwd).unwrap();
    let validate = |report: &str| {
        Command::new(autra_bin())
            .current_dir(&cwd)
            .arg("validate")
            .arg(&manifest)
            .args(["--report", report])
            .output()
            .unwrap()
    };

    let expected = workspace.validation_report().unwrap();
    for report in ["out/sub/report.json", "out.sarif", "./report.json"] {
        let result = validate(report);
        assert_eq!(
            result.status.code(),
            Some(0),
            "{report}: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(String::from_utf8_lossy(&result.stdout).contains(&format!("wrote {report}")));
        let bytes = fs::read(cwd.join(report)).unwrap();
        if report.ends_with(".sarif") {
            let sarif: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(sarif["version"], "2.1.0");
        } else {
            assert_eq!(
                serde_json::from_slice::<ValidationReport>(&bytes).unwrap(),
                expected
            );
        }
    }
    assert_eq!(validate("../escape/report.json").status.code(), Some(3));
    assert!(!dir.join("escape").exists());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&dir, cwd.join("link")).unwrap();
        assert_eq!(validate("link/new/report.json").status.code(), Some(3));
        assert!(!dir.join("new").exists());
    }
    fs::remove_dir_all(dir).unwrap();
}
