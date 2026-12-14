use super::{AUTOSAR_HEADER, PlannedChannel, SCALAR_TYPES, STANDARD_TYPES_XML};
use roxmltree::Document;

pub(in crate::dbc) fn render_types(channels: &[PlannedChannel<'_>]) -> String {
    let doc = Document::parse(STANDARD_TYPES_XML).ok();
    let mut elements = String::new();

    for meta in SCALAR_TYPES {
        elements.push_str(&format!(
            r#"        <SW-BASE-TYPE>
          <SHORT-NAME>{base}</SHORT-NAME>
          <CATEGORY>FIXED_LENGTH</CATEGORY>
          <BASE-TYPE-SIZE>{bits}</BASE-TYPE-SIZE>
          <BASE-TYPE-ENCODING>{enc}</BASE-TYPE-ENCODING>
          <NATIVE-DECLARATION>{native}</NATIVE-DECLARATION>
        </SW-BASE-TYPE>
        <IMPLEMENTATION-DATA-TYPE>
          <SHORT-NAME>{native}</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
          <SW-DATA-DEF-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/{base}</BASE-TYPE-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </SW-DATA-DEF-PROPS>
        </IMPLEMENTATION-DATA-TYPE>
        <APPLICATION-PRIMITIVE-DATA-TYPE>
          <SHORT-NAME>{app}</SHORT-NAME>
          <CATEGORY>VALUE</CATEGORY>
        </APPLICATION-PRIMITIVE-DATA-TYPE>
"#,
            base = meta.base_name,
            bits = meta.bits,
            enc = meta.encoding,
            native = meta.native,
            app = meta.app_name,
        ));
    }

    // Record types for DBC SIG_GROUP_ -> ComSignalGroup mappings.
    let mut group_maps = String::new();
    let mut group_elements = String::new();
    for ch in channels {
        for frame in &ch.frames {
            for group in &frame.signal_groups {
                let mut app_fields = String::new();
                let mut impl_fields = String::new();
                for &idx in &group.member_indices {
                    let sig = &frame.signals[idx];
                    app_fields.push_str(&format!(
                        r#"            <APPLICATION-RECORD-ELEMENT>
              <SHORT-NAME>{field}</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</TYPE-TREF>
            </APPLICATION-RECORD-ELEMENT>
"#,
                        field = sig.short_name,
                        app = sig.meta.app_name,
                    ));
                    impl_fields.push_str(&format!(
                        r#"            <IMPLEMENTATION-DATA-TYPE-ELEMENT>
              <SHORT-NAME>{field}</SHORT-NAME>
              <CATEGORY>TYPE_REFERENCE</CATEGORY>
              <SW-DATA-DEF-PROPS>
                <SW-DATA-DEF-PROPS-VARIANTS>
                  <SW-DATA-DEF-PROPS-CONDITIONAL>
                    <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{native}</IMPLEMENTATION-DATA-TYPE-REF>
                  </SW-DATA-DEF-PROPS-CONDITIONAL>
                </SW-DATA-DEF-PROPS-VARIANTS>
              </SW-DATA-DEF-PROPS>
            </IMPLEMENTATION-DATA-TYPE-ELEMENT>
"#,
                        field = sig.short_name,
                        native = sig.meta.native,
                    ));
                }
                group_elements.push_str(&format!(
                    r#"        <APPLICATION-RECORD-DATA-TYPE>
          <SHORT-NAME>{app_rec}</SHORT-NAME>
          <CATEGORY>STRUCTURE</CATEGORY>
          <ELEMENTS>
{app_fields}          </ELEMENTS>
        </APPLICATION-RECORD-DATA-TYPE>
        <IMPLEMENTATION-DATA-TYPE>
          <SHORT-NAME>{impl_rec}</SHORT-NAME>
          <CATEGORY>STRUCTURE</CATEGORY>
          <SUB-ELEMENTS>
{impl_fields}          </SUB-ELEMENTS>
        </IMPLEMENTATION-DATA-TYPE>
        <SENDER-RECEIVER-INTERFACE>
          <SHORT-NAME>{iface}</SHORT-NAME>
          <IS-SERVICE>false</IS-SERVICE>
          <DATA-ELEMENTS>
            <VARIABLE-DATA-PROTOTYPE>
              <SHORT-NAME>Value</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-RECORD-DATA-TYPE">/Types/{app_rec}</TYPE-TREF>
            </VARIABLE-DATA-PROTOTYPE>
          </DATA-ELEMENTS>
        </SENDER-RECEIVER-INTERFACE>
"#,
                    app_rec = group.app_record_name,
                    impl_rec = group.impl_record_name,
                    iface = group.interface_name,
                ));
                group_maps.push_str(&format!(
                    r#"            <DATA-TYPE-MAP>
              <APPLICATION-DATA-TYPE-REF DEST="APPLICATION-RECORD-DATA-TYPE">/Types/{app_rec}</APPLICATION-DATA-TYPE-REF>
              <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{impl_rec}</IMPLEMENTATION-DATA-TYPE-REF>
            </DATA-TYPE-MAP>
"#,
                    app_rec = group.app_record_name,
                    impl_rec = group.impl_record_name,
                ));
            }
        }
    }

    // DataTypeMappingSet mapping all scalar and signal-group application types.
    elements.push_str("        <DATA-TYPE-MAPPING-SET>\n          <SHORT-NAME>ApplicationTypes</SHORT-NAME>\n          <DATA-TYPE-MAPS>\n");
    for meta in SCALAR_TYPES {
        elements.push_str(&format!(
            r#"            <DATA-TYPE-MAP>
              <APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</APPLICATION-DATA-TYPE-REF>
              <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{native}</IMPLEMENTATION-DATA-TYPE-REF>
            </DATA-TYPE-MAP>
"#,
            app = meta.app_name,
            native = meta.native,
        ));
    }
    elements.push_str(&group_maps);
    elements.push_str("          </DATA-TYPE-MAPS>\n        </DATA-TYPE-MAPPING-SET>\n");

    // One Sender-Receiver interface per scalar type.
    for meta in SCALAR_TYPES {
        elements.push_str(&format!(
            r#"        <SENDER-RECEIVER-INTERFACE>
          <SHORT-NAME>{iface}</SHORT-NAME>
          <IS-SERVICE>false</IS-SERVICE>
          <DATA-ELEMENTS>
            <VARIABLE-DATA-PROTOTYPE>
              <SHORT-NAME>Value</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</TYPE-TREF>
            </VARIABLE-DATA-PROTOTYPE>
          </DATA-ELEMENTS>
        </SENDER-RECEIVER-INTERFACE>
"#,
            iface = meta.interface_name,
            app = meta.app_name,
        ));
    }
    elements.push_str(&group_elements);

    // Preserve DCM array type, DCM client-server interface, and Host_* base types from template.
    if let Some(doc) = doc {
        for node in doc.descendants().filter(|n| n.is_element()) {
            let tag = node.tag_name().name();
            let short = node
                .children()
                .find(|c| c.has_tag_name("SHORT-NAME"))
                .and_then(|c| c.text())
                .unwrap_or("");
            let keep = (tag == "IMPLEMENTATION-DATA-TYPE"
                && short == "Dcm_DataElement_ApplicationValueType")
                || (tag == "CLIENT-SERVER-INTERFACE" && short == "DataServices_ApplicationValue")
                || (tag == "SW-BASE-TYPE" && short.starts_with("Host_"));
            if keep {
                elements.push_str("        ");
                elements.push_str(&STANDARD_TYPES_XML[node.range()]);
                elements.push('\n');
            }
        }
    }

    format!(
        r#"{AUTOSAR_HEADER}
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Types</SHORT-NAME>
      <ELEMENTS>
{elements}      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>
"#
    )
}
