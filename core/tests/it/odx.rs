use super::{Scratch, uds};
use autosar_config_core::Workspace;
use autosar_config_core::arxml::diagnostics::DiagnosticChange;
use autosar_config_core::integration::InputSource;
use autosar_config_core::odx::{ODX_MODEL_VERSION, validate_odx_d_xml};
use roxmltree::Document;
use serde_json::json;
use std::fs;

fn write_sources_workspace(dir: &std::path::Path, sources: Vec<InputSource>) -> Workspace {
    let mut paths = Vec::with_capacity(sources.len());
    for source in sources {
        let dest = dir.join(source.logical_path());
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&dest, source.bytes()).unwrap();
        paths.push(dest);
    }
    Workspace::open(paths).unwrap()
}

fn find_sd<'a>(doc: &'a Document<'a>, si: &str) -> Option<&'a str> {
    doc.descendants()
        .find(|n| n.has_tag_name("SD") && n.attribute("SI") == Some(si))
        .and_then(|n| n.text())
        .map(str::trim)
}

#[test]
fn full_stack_snapshot_and_control_odx_export_passes_strict_iso22901_roundtrip() {
    // 1. Full stack with Dem DTCs, aging threshold, freeze frame records + environment DIDs, 0x19 01/02/04, 0x14, 0x22, 0x2E, 0x27, 0x31, 0x85.
    let scratch_snap = Scratch::new();
    let ws_snap =
        write_sources_workspace(&scratch_snap.0, uds::snapshot_records(uds::sources(), "3"));
    let exported_a = ws_snap.export_odx_d().unwrap();
    let exported_b = ws_snap.export_odx_d().unwrap();
    assert_eq!(
        exported_a.xml, exported_b.xml,
        "ODX-D export must be byte-for-byte deterministic"
    );

    let report = validate_odx_d_xml(&exported_a.xml).unwrap();
    assert_eq!(report.model_version, ODX_MODEL_VERSION);
    assert!(report.id_count > 20);
    assert!(report.id_ref_count > 20);
    assert!(
        report
            .state_chart_short_names
            .contains(&"DiagnosticSession".to_owned()),
        "missing DiagnosticSession state chart: {:?}",
        report.state_chart_short_names
    );
    assert!(
        report
            .state_chart_short_names
            .contains(&"SecurityAccess".to_owned()),
        "missing SecurityAccess state chart: {:?}",
        report.state_chart_short_names
    );
    assert!(
        report.dtc_codes.contains(&1_193_046),
        "expected DTC 0x123456 (1193046), got {:?}",
        report.dtc_codes
    );
    assert!(
        report.dtc_codes.contains(&6_636_321),
        "expected DTC 0x654321 (6636321), got {:?}",
        report.dtc_codes
    );
    assert!(
        !report.env_data_short_names.is_empty(),
        "expected freeze frame ENV-DATA entries"
    );
    assert!(
        report.unit_short_names.contains(&"Millisecond".to_owned()),
        "expected ms unit in UNIT-SPEC"
    );

    let doc = Document::parse(&exported_a.xml).unwrap();
    // Verify DoCAN comm parameters match the ECU integration plan!
    let plan = ws_snap.saved_integration_plan().unwrap();
    let tp = plan.description().diagnostic_transport.as_ref().unwrap();
    let expected_req = format!("0x{:03X}", tp.request_can_id);
    let expected_resp = format!("0x{:03X}", tp.response_can_id);
    assert_eq!(
        find_sd(&doc, "CP_CanPhysReqId"),
        Some(expected_req.as_str())
    );
    assert_eq!(
        find_sd(&doc, "CP_CanRespUSDTId"),
        Some(expected_resp.as_str())
    );
    assert_eq!(
        find_sd(&doc, "CP_P2MaxMs"),
        Some(tp.p2_ms.to_string().as_str())
    );
    assert_eq!(
        find_sd(&doc, "CP_S3ServerMs"),
        Some(tp.s3_ms.to_string().as_str())
    );

    // Verify all expected services are present: 0x10, 0x22, 0x2E, 0x27, 0x31, 0x19 (01/02/04), 0x14, 0x3E, 0x85.
    for required_prefix in [
        "DiagnosticSessionControl_DCM_DEFAULT_SESSION",
        "DiagnosticSessionControl_DCM_EXTENDED_DIAGNOSTIC_SESSION",
        "ReadDID_F186_ActiveDiagnosticSession",
        "WriteDID_",
        "SecurityAccess_RequestSeed_L1_",
        "SecurityAccess_SendKey_L1_",
        "Routine_Start_0201_",
        "Routine_Stop_0201_",
        "Routine_RequestResults_0201_",
        "ReadDTCInformation_ReportNumberOfDTCByStatusMask",
        "ReadDTCInformation_ReportDTCByStatusMask",
        "ReadDTCInformation_ReportDTCSnapshotRecordByDTCNumber",
        "ClearDiagnosticInformation",
        "TesterPresent",
        "ControlDTCSetting_On",
        "ControlDTCSetting_Off",
    ] {
        assert!(
            report
                .service_short_names
                .iter()
                .any(|s| s.starts_with(required_prefix)),
            "missing service starting with '{required_prefix}' in {:?}",
            report.service_short_names
        );
    }

    // Verify Dem DTCs match ECU plan DemContract 1-to-1 and include aging & freeze frame metadata.
    let dem_plan = plan.description().dem.as_ref().unwrap();
    let expected_dtcs: Vec<u32> = dem_plan
        .events
        .iter()
        .filter(|e| e.dtc != 0)
        .map(|e| e.dtc)
        .collect();
    let mut actual_dtcs = report.dtc_codes.clone();
    actual_dtcs.sort_unstable();
    let mut sorted_expected = expected_dtcs;
    sorted_expected.sort_unstable();
    assert_eq!(actual_dtcs, sorted_expected);
    assert!(exported_a.xml.contains("AgingThreshold:3 cycles"));
    assert!(exported_a.xml.contains("FreezeFrameMetadata"));
    assert!(exported_a.xml.contains("<ENV-DATA-DESCS>"));
    assert!(exported_a.xml.contains("<ENV-DATAS>"));

    // 2. Full control stack with Programming session (0x10 02), ECUReset (0x11), CommunicationControl (0x28).
    let scratch_ctrl = Scratch::new();
    let ws_ctrl = write_sources_workspace(&scratch_ctrl.0, uds::control_sources());
    let ctrl_export = ws_ctrl.export_odx_d().unwrap();
    let ctrl_report = validate_odx_d_xml(&ctrl_export.xml).unwrap();
    for expected in [
        "ECUReset_HardReset",
        "ECUReset_SoftReset",
        "CommunicationControl_EnableRxAndTx",
        "CommunicationControl_DisableRxAndTx",
    ] {
        assert!(
            ctrl_report
                .service_short_names
                .iter()
                .any(|s| s == expected),
            "missing '{expected}' in {:?}",
            ctrl_report.service_short_names
        );
    }
    assert!(
        ctrl_export.summary.session_count >= 3,
        "expected >= 3 sessions including Programming, got {}",
        ctrl_export.summary.session_count
    );
}

#[test]
fn compu_method_unit_spec_and_xml_escaping_roundtrip() {
    let scratch = Scratch::new();
    let arxml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>System</SHORT-NAME>
      <ELEMENTS>
        <ECU-INSTANCE><SHORT-NAME>PowertrainEcu</SHORT-NAME></ECU-INSTANCE>
        <UNIT>
          <SHORT-NAME>DegreeCelsius</SHORT-NAME>
          <DISPLAY-NAME>degC &lt;C&gt;</DISPLAY-NAME>
          <FACTOR-SI-TO-UNIT>1</FACTOR-SI-TO-UNIT>
          <OFFSET-SI-TO-UNIT>-273.15</OFFSET-SI-TO-UNIT>
        </UNIT>
        <COMPU-METHOD>
          <SHORT-NAME>CM_CoolantTemp</SHORT-NAME>
          <CATEGORY>LINEAR</CATEGORY>
          <UNIT-REF DEST="UNIT">/System/DegreeCelsius</UNIT-REF>
          <COMPU-INTERNAL-TO-PHYS>
            <COMPU-SCALES>
              <COMPU-SCALE>
                <SHORT-LABEL>TempScale</SHORT-LABEL>
                <LOWER-LIMIT>0</LOWER-LIMIT>
                <UPPER-LIMIT>255</UPPER-LIMIT>
                <COMPU-RATIONAL-COEFFS>
                  <COMPU-NUMERATOR>
                    <V>-40</V>
                    <V>0.5</V>
                  </COMPU-NUMERATOR>
                  <COMPU-DENOMINATOR>
                    <V>1</V>
                  </COMPU-DENOMINATOR>
                </COMPU-RATIONAL-COEFFS>
              </COMPU-SCALE>
            </COMPU-SCALES>
          </COMPU-INTERNAL-TO-PHYS>
        </COMPU-METHOD>
        <DATA-CONSTR>
          <SHORT-NAME>DC_CoolantTemp</SHORT-NAME>
          <DATA-CONSTR-RULES>
            <DATA-CONSTR-RULE>
              <PHYS-CONSTRS>
                <LOWER-LIMIT>-40</LOWER-LIMIT>
                <UPPER-LIMIT>87.5</UPPER-LIMIT>
              </PHYS-CONSTRS>
            </DATA-CONSTR-RULE>
          </DATA-CONSTR-RULES>
        </DATA-CONSTR>
        <IMPLEMENTATION-DATA-TYPE>
          <SHORT-NAME>Dcm_DataElement_CoolantTempDataType</SHORT-NAME>
          <SW-DATA-DEF-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <COMPU-METHOD-REF DEST="COMPU-METHOD">/System/CM_CoolantTemp</COMPU-METHOD-REF>
                <DATA-CONSTR-REF DEST="DATA-CONSTR">/System/DC_CoolantTemp</DATA-CONSTR-REF>
                <UNIT-REF DEST="UNIT">/System/DegreeCelsius</UNIT-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </SW-DATA-DEF-PROPS>
        </IMPLEMENTATION-DATA-TYPE>
      </ELEMENTS>
    </AR-PACKAGE>
    <AR-PACKAGE>
      <SHORT-NAME>Configuration</SHORT-NAME>
      <ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES>
          <SHORT-NAME>Dcm</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Dcm</DEFINITION-REF>
          <CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>Config</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet</DEFINITION-REF>
              <SUB-CONTAINERS>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>Dsp</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp</DEFINITION-REF>
                  <SUB-CONTAINERS>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>DCM_DEFAULT_SESSION</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionLevel</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionP2ServerMax</DEFINITION-REF><VALUE>0.05</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionP2StarServerMax</DEFINITION-REF><VALUE>5.0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                    </ECUC-CONTAINER-VALUE>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>CoolantTempData</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataType</DEFINITION-REF><VALUE>UINT8</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataByteSize</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataEndianness</DEFINITION-REF><VALUE>BIG_ENDIAN</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                    </ECUC-CONTAINER-VALUE>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>CoolantTempInfo</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo</DEFINITION-REF>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Read</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidRead</DEFINITION-REF>
                          <REFERENCE-VALUES>
                            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidRead/DcmDspDidReadSessionRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dcm/Config/Dsp/DCM_DEFAULT_SESSION</VALUE-REF></ECUC-REFERENCE-VALUE>
                          </REFERENCE-VALUES>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>CoolantTemp</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidIdentifier</DEFINITION-REF><VALUE>4096</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidUsed</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidInfoRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dcm/Config/Dsp/CoolantTempInfo</VALUE-REF></ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>Sig</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal</DEFINITION-REF>
                          <PARAMETER-VALUES>
                            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidByteOffset</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                          </PARAMETER-VALUES>
                          <REFERENCE-VALUES>
                            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidDataRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dcm/Config/Dsp/CoolantTempData</VALUE-REF></ECUC-REFERENCE-VALUE>
                          </REFERENCE-VALUES>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
                  </SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>Sid22</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService/DcmDsdSidTabServiceId</DEFINITION-REF><VALUE>34</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService/DcmDsdServiceUsed</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                </ECUC-CONTAINER-VALUE>
              </SUB-CONTAINERS>
            </ECUC-CONTAINER-VALUE>
          </CONTAINERS>
        </ECUC-MODULE-CONFIGURATION-VALUES>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#;
    let path = scratch.0.join("compu.arxml");
    fs::write(&path, arxml).unwrap();
    let ws = Workspace::open(vec![path]).unwrap();
    let exported = ws.export_odx_d().unwrap();
    let report = validate_odx_d_xml(&exported.xml).unwrap();
    assert!(
        report
            .unit_short_names
            .contains(&"DegreeCelsius".to_owned())
    );
    assert!(exported.xml.contains("<CATEGORY>LINEAR</CATEGORY>"));
    assert!(exported.xml.contains("<V>-40</V>"));
    assert!(exported.xml.contains("<V>0.5</V>"));
    assert!(
        exported
            .xml
            .contains("<DISPLAY-NAME>degC &lt;C&gt;</DISPLAY-NAME>")
    );
    assert!(
        exported
            .xml
            .contains("<LOWER-LIMIT INTERVAL-TYPE=\"CLOSED\">-40</LOWER-LIMIT>")
    );
    assert!(
        exported
            .xml
            .contains("<UPPER-LIMIT INTERVAL-TYPE=\"CLOSED\">87.5</UPPER-LIMIT>")
    );
    assert!(exported.xml.contains("BASE-DATA-TYPE=\"A_FLOAT64\""));
}

#[test]
fn workspace_did_and_dtc_mutations_reexport_deterministically_and_match_plan() {
    let scratch = Scratch::new();
    let mut ws = Workspace::create(&scratch.0, "SyncDiagEcu").unwrap();

    let before = ws.export_odx_d().unwrap();
    let before_report = validate_odx_d_xml(&before.xml).unwrap();
    assert_eq!(before.summary.dtc_count, 0);
    assert!(
        !before_report
            .service_short_names
            .iter()
            .any(|s| s.contains("F190"))
    );

    // Mutate workspace: add security level, writable DID 0xF190, routine 0x0201, and Dem DTC 0x001A2B.
    let sec_path = ws
        .apply_diagnostic_change(
            &serde_json::from_value::<DiagnosticChange>(
                json!({"security":{"name":"FactoryUnlock"}}),
            )
            .unwrap(),
            None,
        )
        .unwrap();
    let did_path = ws
        .apply_diagnostic_change(
            &serde_json::from_value::<DiagnosticChange>(json!({
                "did": {
                    "name": "VehicleVin",
                    "id": "0xF190",
                    "length": 17,
                    "writable": true,
                    "writeSecurity": sec_path
                }
            }))
            .unwrap(),
            None,
        )
        .unwrap();
    let _routine_path = ws
        .apply_diagnostic_change(
            &serde_json::from_value::<DiagnosticChange>(json!({
                "routine": {
                    "name": "SelfCheck",
                    "id": "0x0201",
                    "start": {"inputBytes": 2, "outputBytes": 4}
                }
            }))
            .unwrap(),
            None,
        )
        .unwrap();
    let dtc_path = ws
        .apply_diagnostic_change(
            &serde_json::from_value::<DiagnosticChange>(json!({
                "event": {"name": "BatteryOverVoltage", "dtc": "0x001A2B"}
            }))
            .unwrap(),
            None,
        )
        .unwrap();
    ws.save().unwrap();

    let out_file = scratch.0.join("out/sync.odx-d");
    let outcome = ws.export_odx_d_to_file(&out_file).unwrap();
    assert!(out_file.is_file());
    assert!(outcome.bytes_written > 0);
    let xml = fs::read_to_string(&out_file).unwrap();
    let after_report = validate_odx_d_xml(&xml).unwrap();

    assert!(
        after_report
            .service_short_names
            .contains(&"ReadDID_F190_VehicleVin".to_owned())
    );
    assert!(
        after_report
            .service_short_names
            .contains(&"WriteDID_F190_VehicleVin".to_owned())
    );
    assert!(
        after_report
            .service_short_names
            .contains(&"SecurityAccess_RequestSeed_L1_FactoryUnlock".to_owned())
    );
    assert!(
        after_report
            .service_short_names
            .contains(&"Routine_Start_0201_SelfCheck".to_owned())
    );
    assert_eq!(after_report.dtc_codes, vec![0x001a2b]);

    // Verify 100% consistency with the ECU integration plan!
    let plan = ws.saved_integration_plan().unwrap();
    let dem = plan.description().dem.as_ref().unwrap();
    assert_eq!(
        dem.events
            .iter()
            .filter(|e| e.dtc != 0)
            .map(|e| e.dtc)
            .collect::<Vec<_>>(),
        after_report.dtc_codes
    );

    // Delete DID 0xF190 and Dem event, save, re-export, verify removal is reflected deterministically.
    ws.apply_diagnostic_change(&DiagnosticChange::Delete(did_path), None)
        .unwrap();
    ws.apply_diagnostic_change(&DiagnosticChange::Delete(dtc_path), None)
        .unwrap();
    ws.save().unwrap();

    let pruned = ws.export_odx_d().unwrap();
    let pruned_report = validate_odx_d_xml(&pruned.xml).unwrap();
    assert!(
        !pruned_report
            .service_short_names
            .iter()
            .any(|s| s.contains("F190"))
    );
    assert!(pruned_report.dtc_codes.is_empty());
}

#[test]
fn rejects_project_without_diagnostics_honestly_and_catches_invalid_odx_xml() {
    let scratch = Scratch::new();
    let com_only = r#"<?xml version="1.0" encoding="UTF-8"?>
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
"#;
    let arxml_path = scratch.0.join("com_only.arxml");
    fs::write(&arxml_path, com_only).unwrap();
    let ws = Workspace::open(vec![arxml_path]).unwrap();

    let err = ws.export_odx_d().unwrap_err();
    assert_eq!(
        serde_json::to_value(&err).unwrap()["key"],
        "backend.odx.export_no_diagnostics"
    );
    let out_file = scratch.0.join("should_not_exist.odx-d");
    assert!(ws.export_odx_d_to_file(&out_file).is_err());
    assert!(!out_file.exists());

    // Validator catches dangling ID-REF, wrong MODEL-VERSION, and out-of-order elements.
    let dangling = r#"<?xml version="1.0" encoding="UTF-8"?>
<ODX MODEL-VERSION="2.2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <DIAG-LAYER-CONTAINER ID="DLC_Ecu">
    <SHORT-NAME>Ecu</SHORT-NAME>
    <BASE-VARIANTS>
      <BASE-VARIANT ID="BV_Ecu">
        <SHORT-NAME>Ecu</SHORT-NAME>
        <DIAG-COMMS>
          <DIAG-SERVICE ID="DS_1">
            <SHORT-NAME>S1</SHORT-NAME>
            <REQUEST-REF ID-REF="RQ_MISSING"/>
          </DIAG-SERVICE>
        </DIAG-COMMS>
      </BASE-VARIANT>
    </BASE-VARIANTS>
  </DIAG-LAYER-CONTAINER>
</ODX>"#;
    assert!(
        validate_odx_d_xml(dangling)
            .unwrap_err()
            .contains("dangling ID-REF")
    );

    let bad_order = r#"<?xml version="1.0" encoding="UTF-8"?>
<ODX MODEL-VERSION="2.2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <DIAG-LAYER-CONTAINER ID="DLC_Ecu">
    <BASE-VARIANTS>
      <BASE-VARIANT ID="BV_Ecu">
        <SHORT-NAME>Ecu</SHORT-NAME>
      </BASE-VARIANT>
    </BASE-VARIANTS>
    <SHORT-NAME>Ecu</SHORT-NAME>
  </DIAG-LAYER-CONTAINER>
</ODX>"#;
    assert!(
        validate_odx_d_xml(bad_order)
            .unwrap_err()
            .contains("out of ISO 22901-1 schema order")
    );
}
