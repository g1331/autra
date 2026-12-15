use autosar_config_core::Workspace;
use autosar_config_core::arxml::diagnostics::DiagnosticChange;
use autosar_config_core::dbc::{DbcChannelInput, DbcProjectCreationRequest};
use autosar_config_core::odx::{ODX_MODEL_VERSION, validate_odx_d_xml};
use autosar_config_core::report::{AUTRA_VERSION, ProjectInspectSummary, ValidationReport};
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

fn create_dbc_project(dir: &Path, name: &str, init_app: bool) -> (PathBuf, Workspace) {
    fs::create_dir_all(dir).unwrap();
    let dbc = r#"VERSION ""
NS_ :
BS_:
BU_: BodyEcu Sensor
BO_ 256 SpeedMsg: 8 Sensor
 SG_ SpeedKph : 0|16@1+ (0.1,0) [0|300] "km/h" BodyEcu
BO_ 512 StatusMsg: 8 BodyEcu
 SG_ State : 0|8@1+ (1,0) [0|255] "" Sensor
"#;
    let dbc_path = dir.join("body.dbc");
    fs::write(&dbc_path, dbc).unwrap();

    let project_dir = dir.join("project");
    let preview = Workspace::preview_dbc_project_creation(&DbcProjectCreationRequest {
        directory: project_dir.to_string_lossy().into_owned(),
        name: name.to_owned(),
        ecu_node: "BodyEcu".to_owned(),
        channels: vec![DbcChannelInput {
            channel_name: "MainCan".to_owned(),
            path: dbc_path.to_string_lossy().into_owned(),
        }],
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
    assert!(config_only_dir.join("generated/include/Os_Cfg.h").is_file());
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
