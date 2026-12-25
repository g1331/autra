use super::{AUTOSAR_HEADER, PlannedChannel, admin_data_block, format_f64, format_seconds};

pub(in crate::dbc) fn render_extract(
    project_name: &str,
    ecu_node: &str,
    channels: &[PlannedChannel<'_>],
    diag_req_id: u32,
    diag_resp_id: u32,
) -> String {
    let mut controllers_xml = String::new();
    let mut connectors_xml = String::new();
    let mut clusters_xml = String::new();
    let mut frames_and_signals_xml = String::new();
    let mut fibex_refs_xml = String::new();
    let mut data_mappings_xml = String::new();

    for channel in channels {
        controllers_xml.push_str(&format!(
            "            <CAN-COMMUNICATION-CONTROLLER>\n              <SHORT-NAME>{}</SHORT-NAME>\n            </CAN-COMMUNICATION-CONTROLLER>\n",
            channel.can_controller_extract_name
        ));

        let mut port_instances = String::new();
        let mut frame_triggers = String::new();
        let mut signal_triggers = String::new();
        let mut pdu_triggers = String::new();

        for frame in &channel.frames {
            let dir = if frame.receive { "IN" } else { "OUT" };
            let f_name = &frame.short_name;
            let addr_mode = if frame.source.extended {
                "EXTENDED"
            } else {
                "STANDARD"
            };
            let fd_flag = if frame.source.fd { "true" } else { "false" };

            port_instances.push_str(&format!(
                r#"                <FRAME-PORT>
                  <SHORT-NAME>{f_name}FramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>{f_name}PduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#
            ));

            let mut pdu_sig_trigger_refs = String::new();
            let mut pdu_sig_mappings = String::new();

            for (sig_idx, sig) in frame.signals.iter().enumerate() {
                let s_name = &sig.short_name;
                if sig.receive {
                    let effective_timeout_ms = frame
                        .signal_groups
                        .iter()
                        .find(|g| g.member_indices.contains(&sig_idx))
                        .map_or(sig.source.timeout_ms, |g| g.timeout_ms);
                    let timeout_s = format_seconds(effective_timeout_ms);
                    port_instances.push_str(&format!(
                        r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_name}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                  <FIRST-TIMEOUT>0</FIRST-TIMEOUT>
                  <TIMEOUT>{timeout_s}</TIMEOUT>
                </I-SIGNAL-PORT>
"#
                    ));
                } else {
                    port_instances.push_str(&format!(
                        r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_name}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </I-SIGNAL-PORT>
"#
                    ));
                }

                signal_triggers.push_str(&format!(
                    r#"                    <I-SIGNAL-TRIGGERING>
                      <SHORT-NAME>{s_name}SignalTrigger</SHORT-NAME>
                      <I-SIGNAL-PORT-REFS>
                        <I-SIGNAL-PORT-REF DEST="I-SIGNAL-PORT">/Extract/{project_name}/{conn}/{s_name}SignalPort</I-SIGNAL-PORT-REF>
                      </I-SIGNAL-PORT-REFS>
                      <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_name}Signal</I-SIGNAL-REF>
                    </I-SIGNAL-TRIGGERING>
"#,
                    conn = channel.can_connector_extract_name,
                ));

                pdu_sig_trigger_refs.push_str(&format!(
                    r#"                        <I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
                          <I-SIGNAL-TRIGGERING-REF DEST="I-SIGNAL-TRIGGERING">/Extract/{cluster}/Channel/{s_name}SignalTrigger</I-SIGNAL-TRIGGERING-REF>
                        </I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
"#,
                    cluster = channel.cluster_name,
                ));

                let order = if sig.source.big_endian {
                    "MOST-SIGNIFICANT-BYTE-FIRST"
                } else {
                    "MOST-SIGNIFICANT-BYTE-LAST"
                };
                pdu_sig_mappings.push_str(&format!(
                    r#"            <I-SIGNAL-TO-I-PDU-MAPPING>
              <SHORT-NAME>{s_name}Map</SHORT-NAME>
              <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_name}Signal</I-SIGNAL-REF>
              <PACKING-BYTE-ORDER>{order}</PACKING-BYTE-ORDER>
              <START-POSITION>{start}</START-POSITION>
              <TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY>
            </I-SIGNAL-TO-I-PDU-MAPPING>
"#,
                    start = sig.source.start_bit,
                ));

                let mut sig_meta = vec![
                    ("sourceId", sig.source.source_id.clone()),
                    ("signalName", sig.source.name.clone()),
                    ("factor", format_f64(sig.source.factor)),
                    ("offset", format_f64(sig.source.offset)),
                    ("min", sig.source.min.clone()),
                    ("max", sig.source.max.clone()),
                    ("unit", sig.source.unit.clone()),
                    ("receivers", sig.source.receivers.join(",")),
                ];
                if let Some(comment) = &sig.source.comment {
                    sig_meta.push(("comment", comment.clone()));
                }
                if !sig.source.value_descriptions.is_empty()
                    && let Ok(encoded) = serde_json::to_string(&sig.source.value_descriptions)
                {
                    sig_meta.push(("valueTable", encoded));
                }
                let sig_admin = admin_data_block("          ", &sig_meta);
                frames_and_signals_xml.push_str(&format!(
                    r#"        <I-SIGNAL>
          <SHORT-NAME>{s_name}Signal</SHORT-NAME>
{sig_admin}          <DATA-TYPE-POLICY>OVERRIDE</DATA-TYPE-POLICY>
          <INIT-VALUE>
            <NUMERICAL-VALUE-SPECIFICATION>
              <VALUE>{init}</VALUE>
            </NUMERICAL-VALUE-SPECIFICATION>
          </INIT-VALUE>
          <LENGTH>{len}</LENGTH>
          <NETWORK-REPRESENTATION-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/{base}</BASE-TYPE-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </NETWORK-REPRESENTATION-PROPS>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_name}SystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <SYSTEM-SIGNAL>
          <SHORT-NAME>{s_name}SystemSignal</SHORT-NAME>
        </SYSTEM-SIGNAL>
"#,
                    init = sig.source.initial_value,
                    len = sig.source.bit_length,
                    base = sig.meta.base_name,
                ));

                if !sig.grouped {
                    let port_dest = if sig.receive {
                        "R-PORT-PROTOTYPE"
                    } else {
                        "P-PORT-PROTOTYPE"
                    };
                    data_mappings_xml.push_str(&format!(
                        r#"                <SENDER-RECEIVER-TO-SIGNAL-MAPPING>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/EchoApplicationInstance</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="{port_dest}">/Application/EchoApplication/{s_name}</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_name}SystemSignal</SYSTEM-SIGNAL-REF>
                </SENDER-RECEIVER-TO-SIGNAL-MAPPING>
"#,
                        iface = sig.meta.interface_name,
                    ));
                }
            }

            for group in &frame.signal_groups {
                let g_name = &group.short_name;
                pdu_sig_mappings.push_str(&format!(
                    r#"            <I-SIGNAL-TO-I-PDU-MAPPING>
              <SHORT-NAME>{g_name}GroupMap</SHORT-NAME>
              <I-SIGNAL-GROUP-REF DEST="I-SIGNAL-GROUP">/Extract/{g_name}Group</I-SIGNAL-GROUP-REF>
              <TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY>
            </I-SIGNAL-TO-I-PDU-MAPPING>
"#
                ));
                let mut sys_refs = String::new();
                let mut isig_refs = String::new();
                let mut rec_mappings = String::new();
                for &idx in &group.member_indices {
                    let member = &frame.signals[idx];
                    let m_name = &member.short_name;
                    sys_refs.push_str(&format!(
                        "            <SYSTEM-SIGNAL-REF DEST=\"SYSTEM-SIGNAL\">/Extract/{m_name}SystemSignal</SYSTEM-SIGNAL-REF>\n"
                    ));
                    isig_refs.push_str(&format!(
                        "            <I-SIGNAL-REF DEST=\"I-SIGNAL\">/Extract/{m_name}Signal</I-SIGNAL-REF>\n"
                    ));
                    rec_mappings.push_str(&format!(
                        r#"                      <SENDER-REC-RECORD-ELEMENT-MAPPING>
                        <IMPLEMENTATION-RECORD-ELEMENT-REF DEST="IMPLEMENTATION-DATA-TYPE-ELEMENT">/Types/{impl_rec}/{m_name}</IMPLEMENTATION-RECORD-ELEMENT-REF>
                        <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{m_name}SystemSignal</SYSTEM-SIGNAL-REF>
                      </SENDER-REC-RECORD-ELEMENT-MAPPING>
"#,
                        impl_rec = group.impl_record_name,
                    ));
                }
                let grp_admin = admin_data_block(
                    "          ",
                    &[
                        ("sourceId", group.source.source_id.clone()),
                        ("groupName", group.source.name.clone()),
                        ("repetitions", group.source.repetitions.to_string()),
                    ],
                );
                frames_and_signals_xml.push_str(&format!(
                    r#"        <SYSTEM-SIGNAL-GROUP>
          <SHORT-NAME>{g_name}SystemGroup</SHORT-NAME>
          <SYSTEM-SIGNAL-REFS>
{sys_refs}          </SYSTEM-SIGNAL-REFS>
        </SYSTEM-SIGNAL-GROUP>
        <I-SIGNAL-GROUP>
          <SHORT-NAME>{g_name}Group</SHORT-NAME>
{grp_admin}          <I-SIGNAL-REFS>
{isig_refs}          </I-SIGNAL-REFS>
          <SYSTEM-SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/{g_name}SystemGroup</SYSTEM-SIGNAL-GROUP-REF>
        </I-SIGNAL-GROUP>
"#
                ));
                let port_dest = if group.receive {
                    "R-PORT-PROTOTYPE"
                } else {
                    "P-PORT-PROTOTYPE"
                };
                data_mappings_xml.push_str(&format!(
                    r#"                <SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/EchoApplicationInstance</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="{port_dest}">/Application/EchoApplication/{g_name}</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/{g_name}SystemGroup</SIGNAL-GROUP-REF>
                  <TYPE-MAPPING>
                    <SENDER-REC-RECORD-TYPE-MAPPING>
                      <RECORD-ELEMENT-MAPPINGS>
{rec_mappings}                      </RECORD-ELEMENT-MAPPINGS>
                    </SENDER-REC-RECORD-TYPE-MAPPING>
                  </TYPE-MAPPING>
                </SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>
"#,
                    iface = group.interface_name,
                ));
            }

            frame_triggers.push_str(&format!(
                r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>{f_name}Trigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">/Extract/{project_name}/{conn}/{f_name}FramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/{f_name}Frame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">/Extract/{cluster}/Channel/{f_name}PduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>{addr_mode}</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>{fd_flag}</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>{id}</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#,
                conn = channel.can_connector_extract_name,
                cluster = channel.cluster_name,
                id = frame.source.can_id,
            ));

            pdu_triggers.push_str(&format!(
                r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>{f_name}PduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">/Extract/{project_name}/{conn}/{f_name}PduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_name}Pdu</I-PDU-REF>
                      <I-SIGNAL-TRIGGERINGS>
{pdu_sig_trigger_refs}                      </I-SIGNAL-TRIGGERINGS>
                    </PDU-TRIGGERING>
"#,
                conn = channel.can_connector_extract_name,
            ));

            let mut frame_meta = vec![
                ("sourceId", frame.source.source_id.clone()),
                ("messageName", frame.source.name.clone()),
                ("transmitter", frame.source.transmitter.clone()),
            ];
            if let Some(cycle) = frame.source.cycle_time_ms {
                frame_meta.push(("cycleTimeMs", cycle.to_string()));
            }
            if let Some(comment) = &frame.source.comment {
                frame_meta.push(("comment", comment.clone()));
            }
            let frame_admin = admin_data_block("          ", &frame_meta);
            frames_and_signals_xml.push_str(&format!(
                r#"        <CAN-FRAME>
          <SHORT-NAME>{f_name}Frame</SHORT-NAME>
{frame_admin}          <FRAME-LENGTH>{dlc}</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>{f_name}PduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_name}Pdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>{f_name}Pdu</SHORT-NAME>
          <LENGTH>{dlc}</LENGTH>
          <I-SIGNAL-TO-PDU-MAPPINGS>
{pdu_sig_mappings}          </I-SIGNAL-TO-PDU-MAPPINGS>
        </I-SIGNAL-I-PDU>
"#,
                dlc = frame.source.dlc,
            ));
        }

        // Standard UDS diagnostic transport on Channel 0.
        if channel.index == 0 {
            let conn = &channel.can_connector_extract_name;
            let cluster = &channel.cluster_name;
            port_instances.push_str(
                r#"                <FRAME-PORT>
                  <SHORT-NAME>DiagRequestFramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>DiagRequestPduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
                <FRAME-PORT>
                  <SHORT-NAME>DiagResponseFramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>DiagResponsePduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#,
            );
            frame_triggers.push_str(&format!(
                r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>DiagRequestTrigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">/Extract/{project_name}/{conn}/DiagRequestFramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/DiagRequestFrame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">/Extract/{cluster}/Channel/DiagRequestPduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>STANDARD</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>false</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>{diag_req_id}</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>DiagResponseTrigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">/Extract/{project_name}/{conn}/DiagResponseFramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/DiagResponseFrame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">/Extract/{cluster}/Channel/DiagResponsePduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>STANDARD</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>false</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>{diag_resp_id}</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#
            ));
            pdu_triggers.push_str(&format!(
                r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>DiagRequestPduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">/Extract/{project_name}/{conn}/DiagRequestPduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="N-PDU">/Extract/DiagRequestPdu</I-PDU-REF>
                    </PDU-TRIGGERING>
                    <PDU-TRIGGERING>
                      <SHORT-NAME>DiagResponsePduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">/Extract/{project_name}/{conn}/DiagResponsePduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="N-PDU">/Extract/DiagResponsePdu</I-PDU-REF>
                    </PDU-TRIGGERING>
"#
            ));
        }

        connectors_xml.push_str(&format!(
            r#"            <CAN-COMMUNICATION-CONNECTOR>
              <SHORT-NAME>{conn}</SHORT-NAME>
              <COMM-CONTROLLER-REF DEST="CAN-COMMUNICATION-CONTROLLER">/Extract/{project_name}/{ctrl}</COMM-CONTROLLER-REF>
              <ECU-COMM-PORT-INSTANCES>
{port_instances}              </ECU-COMM-PORT-INSTANCES>
            </CAN-COMMUNICATION-CONNECTOR>
"#,
            conn = channel.can_connector_extract_name,
            ctrl = channel.can_controller_extract_name,
        ));

        let mut metadata = vec![
            ("sourceId", channel.source.source_id.clone()),
            ("channelName", channel.source.channel_name.clone()),
            ("fileName", channel.source.file_name.clone()),
            ("nodes", channel.source.nodes.join(",")),
        ];
        if let Some(ecu_node) = channel.dbc_ecu_node {
            metadata.push(("ecuNode", ecu_node.to_owned()));
        }
        let ch_admin = admin_data_block("          ", &metadata);
        clusters_xml.push_str(&format!(
            r#"        <CAN-CLUSTER>
          <SHORT-NAME>{cluster}</SHORT-NAME>
{ch_admin}          <CAN-CLUSTER-VARIANTS>
            <CAN-CLUSTER-CONDITIONAL>
              <BAUDRATE>{baud}</BAUDRATE>
              <PHYSICAL-CHANNELS>
                <CAN-PHYSICAL-CHANNEL>
                  <SHORT-NAME>Channel</SHORT-NAME>
                  <COMM-CONNECTORS>
                    <COMMUNICATION-CONNECTOR-REF-CONDITIONAL>
                      <COMMUNICATION-CONNECTOR-REF DEST="CAN-COMMUNICATION-CONNECTOR">/Extract/{project_name}/{conn}</COMMUNICATION-CONNECTOR-REF>
                    </COMMUNICATION-CONNECTOR-REF-CONDITIONAL>
                  </COMM-CONNECTORS>
                  <FRAME-TRIGGERINGS>
{frame_triggers}                  </FRAME-TRIGGERINGS>
                  <I-SIGNAL-TRIGGERINGS>
{signal_triggers}                  </I-SIGNAL-TRIGGERINGS>
                  <PDU-TRIGGERINGS>
{pdu_triggers}                  </PDU-TRIGGERINGS>
                </CAN-PHYSICAL-CHANNEL>
              </PHYSICAL-CHANNELS>
            </CAN-CLUSTER-CONDITIONAL>
          </CAN-CLUSTER-VARIANTS>
        </CAN-CLUSTER>
"#,
            cluster = channel.cluster_name,
            baud = channel.source.nominal_bitrate,
            conn = channel.can_connector_extract_name,
        ));

        fibex_refs_xml.push_str(&format!(
            r#"            <FIBEX-ELEMENT-REF-CONDITIONAL>
              <FIBEX-ELEMENT-REF DEST="CAN-CLUSTER">/Extract/{cluster}</FIBEX-ELEMENT-REF>
            </FIBEX-ELEMENT-REF-CONDITIONAL>
"#,
            cluster = channel.cluster_name,
        ));
    }

    let ecu_admin = admin_data_block("          ", &[("ecuNode", ecu_node.to_owned())]);

    format!(
        r#"{AUTOSAR_HEADER}
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <ECU-INSTANCE>
          <SHORT-NAME>{project_name}</SHORT-NAME>
{ecu_admin}          <COMM-CONTROLLERS>
{controllers_xml}          </COMM-CONTROLLERS>
          <CONNECTORS>
{connectors_xml}          </CONNECTORS>
        </ECU-INSTANCE>
{clusters_xml}{frames_and_signals_xml}        <CAN-FRAME>
          <SHORT-NAME>DiagRequestFrame</SHORT-NAME>
          <FRAME-LENGTH>8</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>DiagRequestPduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="N-PDU">/Extract/DiagRequestPdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
        <N-PDU>
          <SHORT-NAME>DiagRequestPdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </N-PDU>
        <CAN-FRAME>
          <SHORT-NAME>DiagResponseFrame</SHORT-NAME>
          <FRAME-LENGTH>8</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>DiagResponsePduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="N-PDU">/Extract/DiagResponsePdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
        <N-PDU>
          <SHORT-NAME>DiagResponsePdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </N-PDU>
        <SYSTEM>
          <SHORT-NAME>ReferenceExtract</SHORT-NAME>
          <CATEGORY>ECU_EXTRACT</CATEGORY>
          <ECU-EXTRACT-VERSION>1.0.0</ECU-EXTRACT-VERSION>
          <FIBEX-ELEMENTS>
            <FIBEX-ELEMENT-REF-CONDITIONAL>
              <FIBEX-ELEMENT-REF DEST="ECU-INSTANCE">/Extract/{project_name}</FIBEX-ELEMENT-REF>
            </FIBEX-ELEMENT-REF-CONDITIONAL>
{fibex_refs_xml}          </FIBEX-ELEMENTS>
          <MAPPINGS>
            <SYSTEM-MAPPING>
              <SHORT-NAME>Mapping</SHORT-NAME>
              <DATA-MAPPINGS>
{data_mappings_xml}              </DATA-MAPPINGS>
              <SW-MAPPINGS>
                <SWC-TO-ECU-MAPPING>
                  <SHORT-NAME>EchoToEcu</SHORT-NAME>
                  <COMPONENT-IREFS>
                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/EchoApplicationInstance</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>
                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/DcmService</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>
                    <COMPONENT-IREF>
                      <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">/Extract/ReferenceExtract/RootComposition</CONTEXT-COMPOSITION-REF>
                      <TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/ReferenceComposition/ComMService</TARGET-COMPONENT-REF>
                    </COMPONENT-IREF>
                  </COMPONENT-IREFS>
                  <ECU-INSTANCE-REF DEST="ECU-INSTANCE">/Extract/{project_name}</ECU-INSTANCE-REF>
                </SWC-TO-ECU-MAPPING>
              </SW-MAPPINGS>
            </SYSTEM-MAPPING>
          </MAPPINGS>
          <ROOT-SOFTWARE-COMPOSITIONS>
            <ROOT-SW-COMPOSITION-PROTOTYPE>
              <SHORT-NAME>RootComposition</SHORT-NAME>
              <SOFTWARE-COMPOSITION-TREF DEST="COMPOSITION-SW-COMPONENT-TYPE">/Application/ReferenceComposition</SOFTWARE-COMPOSITION-TREF>
            </ROOT-SW-COMPOSITION-PROTOTYPE>
          </ROOT-SOFTWARE-COMPOSITIONS>
        </SYSTEM>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#
    )
}
