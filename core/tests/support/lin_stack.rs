//! LDF 2.2 fixture and ARXML helpers for R24-11 LIN stack (Lin/LinTrcv/LinIf/LinSM) tests.
use crate::support::os_variants::counter_variant;
use autosar_config_core::integration::InputSource;
use autosar_config_core::ldf::{LdfImportOptions, preview_ldf_import};

pub(crate) const SAMPLE_LIN22_LDF: &str = r#"// Sample LIN 2.2 Body Network LDF
LIN_description_file;
LIN_protocol_version = "2.2";
LIN_language_version = "2.2";
LIN_speed = 19.2 kbps;
Channel_name = "LinBody";

Nodes {
  Master: BodyMaster, 10 ms, 0.5 ms;
  Slaves: WindowSlave, MirrorSlave;
}

Signals {
  WindowCmd: 8, 0x00, BodyMaster, WindowSlave;
  MirrorFoldCmd: 2, 0, BodyMaster, MirrorSlave;
  WindowPos: 8, 0x10, WindowSlave, BodyMaster;
  WindowRespErr: 1, 0, WindowSlave, BodyMaster;
  MirrorTemp: 8, 25, MirrorSlave, BodyMaster;
}

Frames {
  BodyCmdFrame: 0x10, BodyMaster, 2 {
    WindowCmd, 0;
    MirrorFoldCmd, 8;
  }
  WindowStatusFrame: 0x11, WindowSlave, 2 {
    WindowPos, 0;
    WindowRespErr, 8;
  }
  MirrorStatusFrame: 0x12, MirrorSlave, 1 {
    MirrorTemp, 0;
  }
}

Node_attributes {
  WindowSlave {
    LIN_protocol = "2.2";
    configured_NAD = 0x11;
    initial_NAD = 0x11;
    product_id = 0x001E, 0x0100, 0x01;
    response_error = WindowRespErr;
    P2_min = 50 ms;
    ST_min = 0 ms;
  }
}

Schedule_tables {
  NormalTable {
    BodyCmdFrame delay 10 ms;
    WindowStatusFrame delay 10 ms;
    MirrorStatusFrame delay 10 ms;
  }
  DiagTable {
    MasterReq delay 10 ms;
    SlaveResp delay 10 ms;
  }
}

Signal_encoding_types {
  WindowPosEnc {
    physical_value, 0, 100, 1, 0, "pct";
  }
  FoldEnc {
    logical_value, 0, "Unfolded";
    logical_value, 1, "Folded";
  }
}

Signal_representation {
  WindowPosEnc: WindowPos;
  FoldEnc: MirrorFoldCmd;
}
"#;

/// Build a full standard-ECU ARXML input set extended with a COMM_BUS_TYPE_LIN ComM channel,
/// BswMLinSMEnabled=true, and LDF-imported Lin/LinTrcv/LinIf/LinSM ECUC modules.
pub(crate) fn full_lin_stack_variant() -> Vec<InputSource> {
    lin_stack_from_ldf(SAMPLE_LIN22_LDF)
}

pub(crate) fn lin_stack_from_ldf(ldf: &str) -> Vec<InputSource> {
    with_lin_stack(counter_variant(false, 65535), ldf)
}

pub(crate) fn with_lin_stack(mut sources: Vec<InputSource>, ldf: &str) -> Vec<InputSource> {
    let comm_lin_channel_xml = r#"
<ECUC-CONTAINER-VALUE>
  <SHORT-NAME>LinBody</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel</DEFINITION-REF>
  <PARAMETER-VALUES>
    <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMBusType</DEFINITION-REF><VALUE>COMM_BUS_TYPE_LIN</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMChannelId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMMainFunctionPeriod</DEFINITION-REF><VALUE>0.001</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMFullCommRequestNotificationEnabled</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoCom</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoWakeup</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNoWakeUpInhibitionNvmStorage</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
  </PARAMETER-VALUES>
  <SUB-CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>NetworkManagement</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement/ComMNmVariant</DEFINITION-REF><VALUE>NONE</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>LinUserMapping</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMUserPerChannel</DEFINITION-REF>
      <REFERENCE-VALUES>
        <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMUserPerChannel/ComMUserChannel</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/ComM/Config/HostUser</VALUE-REF></ECUC-REFERENCE-VALUE>
      </REFERENCE-VALUES>
    </ECUC-CONTAINER-VALUE>
  </SUB-CONTAINERS>
</ECUC-CONTAINER-VALUE>"#;

    let bswm_lin_port_xml = r#"
<ECUC-CONTAINER-VALUE>
  <SHORT-NAME>CurrentModeLinBody</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort</DEFINITION-REF>
  <PARAMETER-VALUES>
    <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMRequestProcessing</DEFINITION-REF><VALUE>BSWM_IMMEDIATE</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
  </PARAMETER-VALUES>
  <SUB-CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>Initial</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeInitValue</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeInitValue/BswMBswModeInitValue</DEFINITION-REF><VALUE>COMM_NO_COMMUNICATION</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>Source</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource</DEFINITION-REF>
      <SUB-CONTAINERS>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>ComM</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource/BswMComMIndication</DEFINITION-REF>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMModeRequestPort/BswMModeRequestSource/BswMComMIndication/BswMComMChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/ComM/Config/LinBody</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
      </SUB-CONTAINERS>
    </ECUC-CONTAINER-VALUE>
  </SUB-CONTAINERS>
</ECUC-CONTAINER-VALUE>"#;

    // 1. Import LIN ECUC ARXML directly from the LIN 2.2 LDF via the Single-Source-of-Truth importer!
    let mcu_clock_ref = "/Configuration/Mcu/Module/Clock/ClockReference".to_owned();
    let options = LdfImportOptions {
        channel_name: Some("LinBody".into()),
        package_name: "Configuration".into(),
        comm_channel_id: 1,
        lin_channel_id: 0,
        include_trcv: true,
        trcv_channel_id: 0,
        mcu_clock_ref,
        comm_channel_ref: "/Configuration/ComM/Config/LinBody".into(),
        ecuc_pdu_collection_path: Some("/Configuration/EcuC/Config/Pdus".into()),
    };
    let preview = preview_ldf_import(ldf, &options).expect("valid LIN 2.2 LDF");

    // 2. Extend ecuc.arxml with ComM LinBody channel, BswMLinSMEnabled=true, BswM port, EcuC PDUs, and Rte mapping.
    let ecuc = sources
        .iter_mut()
        .find(|s| s.logical_path() == "ecuc.arxml")
        .expect("ecuc.arxml");
    let mut ecuc_xml = String::from_utf8(ecuc.bytes().to_vec()).unwrap();

    // Shift every RteBswPositionInTask / RtePositionInTask > 0 up by 1 so ComM_MainFunction_LinBody takes slot 1.
    let pos_doc = roxmltree::Document::parse(&ecuc_xml).unwrap();
    let mut shifted_positions: Vec<(std::ops::Range<usize>, usize)> = pos_doc
        .descendants()
        .filter(|n| {
            n.children()
                .find(|c| c.has_tag_name("DEFINITION-REF"))
                .and_then(|c| c.text())
                .is_some_and(|d| {
                    d.ends_with("/RteBswPositionInTask") || d.ends_with("/RtePositionInTask")
                })
        })
        .filter_map(|n| n.children().find(|c| c.has_tag_name("VALUE")))
        .filter_map(|v| {
            let num = v.text()?.parse::<usize>().ok()?;
            (num > 0).then(|| (v.range(), num + 1))
        })
        .collect();
    shifted_positions.sort_by_key(|a| std::cmp::Reverse(a.0.start));
    for (range, next_pos) in shifted_positions {
        ecuc_xml.replace_range(range, &format!("<VALUE>{next_pos}</VALUE>"));
    }

    // Merge LIN frame PDUs into existing /Configuration/EcuC/Config/Pdus.
    let pdus_doc = roxmltree::Document::parse(&ecuc_xml).unwrap();
    let pdus_sub_end = pdus_doc
        .descendants()
        .find(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some("Pdus")
        })
        .and_then(|n| n.children().find(|c| c.has_tag_name("SUB-CONTAINERS")))
        .expect("EcuC Pdus SUB-CONTAINERS")
        .range()
        .end;
    let pdus_insert = ecuc_xml[..pdus_sub_end]
        .rfind("</SUB-CONTAINERS>")
        .expect("EcuC Pdus closing tag");
    ecuc_xml.insert_str(pdus_insert, &preview.ecuc_pdu_xml);

    let linsm_param_needle = "/AUTOSAR/EcucDefs/BswM/BswMGeneral/BswMLinSMEnabled</DEFINITION-REF>";
    let linsm_pos = ecuc_xml.find(linsm_param_needle).expect("BswMLinSMEnabled");
    let false_rel = ecuc_xml[linsm_pos..]
        .find("<VALUE>false</VALUE>")
        .expect("BswMLinSMEnabled false value");
    ecuc_xml.replace_range(
        linsm_pos + false_rel..linsm_pos + false_rel + "<VALUE>false</VALUE>".len(),
        "<VALUE>true</VALUE>",
    );
    // Insert LinBody ComMChannel right before HostUser inside ComMConfigSet.
    let comm_user_anchor = "<SHORT-NAME>HostUser</SHORT-NAME>";
    let comm_user_pos = ecuc_xml
        .find(comm_user_anchor)
        .and_then(|p| ecuc_xml[..p].rfind("<ECUC-CONTAINER-VALUE>"))
        .expect("ComM HostUser container");
    ecuc_xml.insert_str(comm_user_pos, comm_lin_channel_xml);

    // Insert BswMModeRequestPort for LinBody right before existing CurrentMode port.
    let bswm_port_anchor = "<SHORT-NAME>CurrentMode</SHORT-NAME>";
    let bswm_port_pos = ecuc_xml
        .find(bswm_port_anchor)
        .and_then(|p| ecuc_xml[..p].rfind("<ECUC-CONTAINER-VALUE>"))
        .expect("BswM CurrentMode container");
    ecuc_xml.insert_str(bswm_port_pos, bswm_lin_port_xml);

    // Clone ComM_MainFunction_Host RteBswEventToTaskMapping for ComM_MainFunction_LinBody at slot 1.
    let rte_doc = roxmltree::Document::parse(&ecuc_xml).unwrap();
    let host_mapping = rte_doc
        .descendants()
        .find(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE")
                && n.children()
                    .find(|c| c.has_tag_name("SHORT-NAME"))
                    .and_then(|c| c.text())
                    == Some("ComM_MainFunction_Host")
        })
        .expect("RteBswEventToTaskMapping ComM_MainFunction_Host");
    let mapping_end = host_mapping.range().end;
    let lin_mapping = ecuc_xml[host_mapping.range()]
        .replace("ComM_MainFunction_Host", "ComM_MainFunction_LinBody")
        .replace("<VALUE>0</VALUE>", "<VALUE>1</VALUE>");
    ecuc_xml.insert_str(mapping_end, &lin_mapping);
    *ecuc = InputSource::new("ecuc.arxml", ecuc_xml.into_bytes()).unwrap();

    // 3. Extend bsw.arxml with ComM_MainFunction_LinBody BSW module entry and timing event.
    let bsw = sources
        .iter_mut()
        .find(|s| s.logical_path() == "bsw.arxml")
        .expect("bsw.arxml");
    let bsw_xml = String::from_utf8(bsw.bytes().to_vec()).unwrap();
    let bsw_doc = roxmltree::Document::parse(&bsw_xml).unwrap();
    let mut bsw_edits: Vec<(usize, String)> = Vec::new();
    for node in bsw_doc.descendants().filter(|n| n.is_element()) {
        let short = node
            .children()
            .find(|c| c.has_tag_name("SHORT-NAME"))
            .and_then(|c| c.text());
        let is_entry_ref = node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
            && node
                .children()
                .find(|c| c.has_tag_name("BSW-MODULE-ENTRY-REF"))
                .and_then(|c| c.text())
                == Some("/AUTOSAR_ComM/BswModuleEntrys/ComM_MainFunction_Host");
        if short.is_some_and(|s| {
            s == "ComM_MainFunction_Host" || s.starts_with("ComM_MainFunction_Host_")
        }) || is_entry_ref
        {
            bsw_edits.push((
                node.range().end,
                bsw_xml[node.range()]
                    .replace("ComM_MainFunction_Host", "ComM_MainFunction_LinBody"),
            ));
        }
    }
    bsw_edits.sort_by_key(|a| std::cmp::Reverse(a.0));
    let mut updated_bsw = bsw_xml;
    for (pos, chunk) in bsw_edits {
        updated_bsw.insert_str(pos, &chunk);
    }
    *bsw = InputSource::new("bsw.arxml", updated_bsw.into_bytes()).unwrap();

    sources.push(InputSource::new("lin_ecuc.arxml", preview.generated_arxml.into_bytes()).unwrap());
    sources
}

/// Insert independent frames before BodyCmdFrame in short-name order.
pub(crate) fn lin_stack_with_extra_frames(count: usize, publisher: &str) -> Vec<InputSource> {
    let mut signals = String::new();
    let mut frames = String::new();
    let receiver = if publisher == "BodyMaster" {
        "WindowSlave"
    } else {
        "BodyMaster"
    };
    for id in (0..60).filter(|id| !(16..=18).contains(id)).take(count) {
        signals.push_str(&format!("  Extra{id}: 8, 0, {publisher}, {receiver};\n"));
        frames.push_str(&format!(
            "  AFrame{id}: {id}, {publisher}, 1 {{ Extra{id}, 0; }}\n"
        ));
    }
    lin_stack_from_ldf(
        &SAMPLE_LIN22_LDF
            .replace("Signals {", &format!("Signals {{\n{signals}"))
            .replace("Frames {", &format!("Frames {{\n{frames}")),
    )
}

pub(crate) fn edit_lin_ecuc(sources: &mut [InputSource], edit: impl FnOnce(&str) -> String) {
    let source = sources
        .iter_mut()
        .find(|s| s.logical_path() == "lin_ecuc.arxml")
        .unwrap();
    let xml = edit(std::str::from_utf8(source.bytes()).unwrap());
    *source = InputSource::new("lin_ecuc.arxml", xml.into_bytes()).unwrap();
}
