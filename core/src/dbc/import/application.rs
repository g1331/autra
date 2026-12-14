use super::{AUTOSAR_HEADER, PlannedChannel, format_seconds};

pub(in crate::dbc) fn render_application(
    channels: &[PlannedChannel<'_>],
    tx_period_ms: u32,
) -> String {
    let mut ports = String::new();
    let mut rx_accesses = String::new();
    let mut tx_accesses = String::new();

    for channel in channels {
        for frame in &channel.frames {
            for sig in frame.signals.iter().filter(|s| !s.grouped) {
                let iface = sig.meta.interface_name;
                if sig.receive {
                    let timeout_s = format_seconds(sig.source.timeout_ms);
                    ports.push_str(&format!(
                        r#"            <R-PORT-PROTOTYPE>
              <SHORT-NAME>{name}</SHORT-NAME>
              <REQUIRED-COM-SPECS>
                <NONQUEUED-RECEIVER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT>
                  <HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>
                  <HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>
                  <INIT-VALUE>
                    <NUMERICAL-VALUE-SPECIFICATION>
                      <VALUE>{init}</VALUE>
                    </NUMERICAL-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-RECEIVER-COM-SPEC>
              </REQUIRED-COM-SPECS>
              <REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</REQUIRED-INTERFACE-TREF>
            </R-PORT-PROTOTYPE>
"#,
                        name = sig.short_name,
                        init = sig.source.initial_value,
                    ));
                    rx_accesses.push_str(&format!(
                        r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>R{name}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/{name}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#,
                        name = sig.short_name,
                    ));
                } else {
                    ports.push_str(&format!(
                        r#"            <P-PORT-PROTOTYPE>
              <SHORT-NAME>{name}</SHORT-NAME>
              <PROVIDED-COM-SPECS>
                <NONQUEUED-SENDER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <INIT-VALUE>
                    <NUMERICAL-VALUE-SPECIFICATION>
                      <VALUE>{init}</VALUE>
                    </NUMERICAL-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-SENDER-COM-SPEC>
              </PROVIDED-COM-SPECS>
              <PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</PROVIDED-INTERFACE-TREF>
            </P-PORT-PROTOTYPE>
"#,
                        name = sig.short_name,
                        init = sig.source.initial_value,
                    ));
                    tx_accesses.push_str(&format!(
                        r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>P{name}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="P-PORT-PROTOTYPE">/Application/EchoApplication/{name}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#,
                        name = sig.short_name,
                    ));
                }
            }
            for group in &frame.signal_groups {
                let g_name = &group.short_name;
                let iface = &group.interface_name;
                let mut fields_xml = String::new();
                for &idx in &group.member_indices {
                    let member = &frame.signals[idx];
                    fields_xml.push_str(&format!(
                        r#"                      <NUMERICAL-VALUE-SPECIFICATION>
                        <VALUE>{init}</VALUE>
                      </NUMERICAL-VALUE-SPECIFICATION>
"#,
                        init = member.source.initial_value,
                    ));
                }
                if group.receive {
                    let timeout_s = format_seconds(group.timeout_ms);
                    ports.push_str(&format!(
                        r#"            <R-PORT-PROTOTYPE>
              <SHORT-NAME>{g_name}</SHORT-NAME>
              <REQUIRED-COM-SPECS>
                <NONQUEUED-RECEIVER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT>
                  <HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>
                  <HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>
                  <INIT-VALUE>
                    <RECORD-VALUE-SPECIFICATION>
                      <FIELDS>
{fields_xml}                      </FIELDS>
                    </RECORD-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-RECEIVER-COM-SPEC>
              </REQUIRED-COM-SPECS>
              <REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</REQUIRED-INTERFACE-TREF>
            </R-PORT-PROTOTYPE>
"#
                    ));
                    rx_accesses.push_str(&format!(
                        r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>R{g_name}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">/Application/EchoApplication/{g_name}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
                    ));
                } else {
                    ports.push_str(&format!(
                        r#"            <P-PORT-PROTOTYPE>
              <SHORT-NAME>{g_name}</SHORT-NAME>
              <PROVIDED-COM-SPECS>
                <NONQUEUED-SENDER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <INIT-VALUE>
                    <RECORD-VALUE-SPECIFICATION>
                      <FIELDS>
{fields_xml}                      </FIELDS>
                    </RECORD-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-SENDER-COM-SPEC>
              </PROVIDED-COM-SPECS>
              <PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</PROVIDED-INTERFACE-TREF>
            </P-PORT-PROTOTYPE>
"#
                    ));
                    tx_accesses.push_str(&format!(
                        r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>P{g_name}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="P-PORT-PROTOTYPE">/Application/EchoApplication/{g_name}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
                    ));
                }
            }
        }
    }

    let rx_block = if rx_accesses.is_empty() {
        String::new()
    } else {
        format!(
            "                  <DATA-RECEIVE-POINT-BY-ARGUMENTS>\n{rx_accesses}                  </DATA-RECEIVE-POINT-BY-ARGUMENTS>\n"
        )
    };
    let tx_block = if tx_accesses.is_empty() {
        String::new()
    } else {
        format!(
            "                  <DATA-SEND-POINTS>\n{tx_accesses}                  </DATA-SEND-POINTS>\n"
        )
    };
    let period_s = format_seconds(tx_period_ms);

    format!(
        r#"{AUTOSAR_HEADER}
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Application</SHORT-NAME>
      <ELEMENTS>
        <APPLICATION-SW-COMPONENT-TYPE>
          <SHORT-NAME>EchoApplication</SHORT-NAME>
          <PORTS>
{ports}            <P-PORT-PROTOTYPE>
              <SHORT-NAME>ApplicationValue</SHORT-NAME>
              <PROVIDED-COM-SPECS>
                <SERVER-COM-SPEC>
                  <OPERATION-REF DEST="CLIENT-SERVER-OPERATION">/Types/DataServices_ApplicationValue/ReadData</OPERATION-REF>
                  <QUEUE-LENGTH>1</QUEUE-LENGTH>
                </SERVER-COM-SPEC>
              </PROVIDED-COM-SPECS>
              <PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Types/DataServices_ApplicationValue</PROVIDED-INTERFACE-TREF>
            </P-PORT-PROTOTYPE>
          </PORTS>
          <INTERNAL-BEHAVIORS>
            <SWC-INTERNAL-BEHAVIOR>
              <SHORT-NAME>Behavior</SHORT-NAME>
              <DATA-TYPE-MAPPING-REFS>
                <DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/Types/ApplicationTypes</DATA-TYPE-MAPPING-REF>
              </DATA-TYPE-MAPPING-REFS>
              <EVENTS>
                <TIMING-EVENT>
                  <SHORT-NAME>Periodic10ms</SHORT-NAME>
                  <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/EchoApplication/Behavior/Periodic</START-ON-EVENT-REF>
                  <PERIOD>{period_s}</PERIOD>
                </TIMING-EVENT>
                <OPERATION-INVOKED-EVENT>
                  <SHORT-NAME>InvokeReadData</SHORT-NAME>
                  <START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/EchoApplication/Behavior/ServerReadData</START-ON-EVENT-REF>
                  <OPERATION-IREF>
                    <CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">/Application/EchoApplication/ApplicationValue</CONTEXT-P-PORT-REF>
                    <TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">/Types/DataServices_ApplicationValue/ReadData</TARGET-PROVIDED-OPERATION-REF>
                  </OPERATION-IREF>
                </OPERATION-INVOKED-EVENT>
              </EVENTS>
              <RUNNABLES>
                <RUNNABLE-ENTITY>
                  <SHORT-NAME>Periodic</SHORT-NAME>
                  <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
{rx_block}{tx_block}                  <SYMBOL>EchoApplication_Periodic</SYMBOL>
                </RUNNABLE-ENTITY>
                <RUNNABLE-ENTITY>
                  <SHORT-NAME>ServerReadData</SHORT-NAME>
                  <CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY>
                  <SYMBOL>EchoApplication_ReadData</SYMBOL>
                </RUNNABLE-ENTITY>
              </RUNNABLES>
              <SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION>
            </SWC-INTERNAL-BEHAVIOR>
          </INTERNAL-BEHAVIORS>
        </APPLICATION-SW-COMPONENT-TYPE>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#
    )
}
