use super::super::super::DbcDirection;
use super::super::super::import::{ScalarTypeMeta, admin_data_block, format_seconds};
use super::super::super::parse::{ParsedMessage, ParsedSignal, ParsedSignalGroup};
use super::{FilePatchSet, build_frame_admin_data, build_signal_admin_data, canif_id_type};
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
pub(super) struct SignalReferences<'a> {
    pub(super) connector_path: &'a str,
    pub(super) cluster_channel_path: &'a str,
    pub(super) echo_swc_path: &'a str,
    pub(super) echo_instance_ref: &'a str,
    pub(super) root_composition_ref: &'a str,
}

#[derive(Clone, Copy)]
pub(super) struct SignalAnchors {
    pub(super) port_instances_anchor: Option<(usize, usize)>,
    pub(super) sig_trigs_anchor: Option<(usize, usize)>,
    pub(super) extract_elems_anchor: Option<(usize, usize)>,
    pub(super) data_mappings_anchor: Option<(usize, usize)>,
    pub(super) echo_ports_anchor: Option<(usize, usize)>,
    pub(super) com_config_anchor: Option<(usize, usize)>,
    pub(super) rte_user_anchor: Option<(usize, usize)>,
}

pub(super) struct PduSignalAnchors {
    pub(super) pdu_trig_sigs_anchor: Option<(usize, usize)>,
    pub(super) pdu_sig_maps_anchor: Option<(usize, usize)>,
    pub(super) com_ipdu_refs_anchor: Option<(usize, usize)>,
}

pub(super) struct FrameHandles {
    pub(super) can_if: u16,
    pub(super) pdur: u16,
}

pub(super) struct AddedSignal<'a> {
    pub(super) short_name: String,
    pub(super) signal: &'a ParsedSignal,
    pub(super) scalar: ScalarTypeMeta,
    pub(super) callback: Option<u16>,
    pub(super) grouped: bool,
    pub(super) group_timeout_ms: Option<u32>,
}

pub(super) struct AddedSignalGroup<'a> {
    pub(super) short_name: String,
    pub(super) app_record_name: String,
    pub(super) impl_record_name: String,
    pub(super) interface_name: String,
    pub(super) group: &'a ParsedSignalGroup,
    pub(super) timeout_ms: u32,
    pub(super) callback: Option<u16>,
    pub(super) member_indices: Vec<usize>,
}

#[derive(Default)]
pub(super) struct PeriodicAccesses {
    pub(super) rx: Vec<String>,
    pub(super) tx: Vec<String>,
}

pub(super) struct ChannelAdditions<'a> {
    pub(super) references: SignalReferences<'a>,
    pub(super) signal_anchors: SignalAnchors,
    pub(super) frame_trigs_anchor: Option<(usize, usize)>,
    pub(super) pdu_trigs_anchor: Option<(usize, usize)>,
    pub(super) ecuc_pdus_anchor: Option<(usize, usize)>,
    pub(super) canif_config_anchor: Option<(usize, usize)>,
    pub(super) pdur_routes_anchor: Option<(usize, usize)>,
    pub(super) types_elems_anchor: Option<(usize, usize)>,
    pub(super) type_maps_anchor: Option<(usize, usize)>,
    pub(super) hrh_ref: &'a str,
    pub(super) tx_buffer_ref: &'a str,
    pub(super) tx_period_s: &'a str,
    pub(super) periodic: PeriodicAccesses,
}

impl ChannelAdditions<'_> {
    pub(super) fn emit_frame(
        &mut self,
        f_short: &str,
        msg: &ParsedMessage,
        handles: FrameHandles,
        planned_sigs: &[AddedSignal<'_>],
        planned_groups: &[AddedSignalGroup<'_>],
        patches: &mut BTreeMap<usize, FilePatchSet>,
    ) {
        let receive = msg.direction == DbcDirection::Rx;
        let FrameHandles {
            can_if: can_if_handle,
            pdur: pdur_handle,
        } = handles;
        let SignalReferences {
            connector_path,
            cluster_channel_path,
            ..
        } = self.references;
        let SignalAnchors {
            port_instances_anchor,
            sig_trigs_anchor,
            extract_elems_anchor,
            data_mappings_anchor,
            echo_ports_anchor,
            com_config_anchor,
            rte_user_anchor,
        } = self.signal_anchors;
        let Self {
            frame_trigs_anchor,
            pdu_trigs_anchor,
            ecuc_pdus_anchor,
            canif_config_anchor,
            pdur_routes_anchor,
            types_elems_anchor,
            type_maps_anchor,
            hrh_ref,
            tx_buffer_ref,
            tx_period_s,
            ..
        } = *self;
        let dir = if receive { "IN" } else { "OUT" };
        let addr_mode = if msg.extended { "EXTENDED" } else { "STANDARD" };
        let fd_flag = if msg.fd { "true" } else { "false" };

        let mut signal_xml = SignalXml {
            port_xml: format!(
                r#"                <FRAME-PORT>
                  <SHORT-NAME>{f_short}FramePort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </FRAME-PORT>
                <I-PDU-PORT>
                  <SHORT-NAME>{f_short}PduPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                </I-PDU-PORT>
"#
            ),
            ..SignalXml::default()
        };
        let pdu_path = format!("/Extract/{f_short}Pdu");
        for signal in planned_sigs {
            signal_xml.append(
                signal,
                receive,
                &pdu_path,
                self.references,
                &mut self.periodic,
            );
        }
        let mut group_types = GroupTypesXml::default();
        let emit_target = GroupEmitTarget {
            receive,
            pdu_path: &pdu_path,
            references: self.references,
        };
        for group in planned_groups {
            signal_xml.append_group(
                group,
                planned_sigs,
                emit_target,
                &mut self.periodic,
                &mut group_types,
            );
        }
        if let Some((file_idx, pos)) = types_elems_anchor
            && !group_types.elements.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, group_types.elements);
        }
        if let Some((file_idx, pos)) = type_maps_anchor
            && !group_types.maps.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, group_types.maps);
        }
        let SignalXml {
            port_xml,
            sig_trigs_xml,
            pdu_sig_trig_refs,
            pdu_sig_maps,
            sig_elems_xml,
            sr_maps_xml,
            echo_ports_xml,
            com_sigs_xml,
            com_ipdu_sig_refs,
            rte_user_sigs_xml,
        } = signal_xml;

        if let Some((file_idx, pos)) = port_instances_anchor {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, port_xml);
        }
        if let Some((file_idx, pos)) = frame_trigs_anchor {
            let trig_xml = format!(
                r#"                    <CAN-FRAME-TRIGGERING>
                      <SHORT-NAME>{f_short}Trigger</SHORT-NAME>
                      <FRAME-PORT-REFS>
                        <FRAME-PORT-REF DEST="FRAME-PORT">{connector_path}/{f_short}FramePort</FRAME-PORT-REF>
                      </FRAME-PORT-REFS>
                      <FRAME-REF DEST="CAN-FRAME">/Extract/{f_short}Frame</FRAME-REF>
                      <PDU-TRIGGERINGS>
                        <PDU-TRIGGERING-REF-CONDITIONAL>
                          <PDU-TRIGGERING-REF DEST="PDU-TRIGGERING">{cluster_channel_path}/{f_short}PduTrigger</PDU-TRIGGERING-REF>
                        </PDU-TRIGGERING-REF-CONDITIONAL>
                      </PDU-TRIGGERINGS>
                      <CAN-ADDRESSING-MODE>{addr_mode}</CAN-ADDRESSING-MODE>
                      <CAN-FD-FRAME-SUPPORT>{fd_flag}</CAN-FD-FRAME-SUPPORT>
                      <IDENTIFIER>{id}</IDENTIFIER>
                    </CAN-FRAME-TRIGGERING>
"#,
                id = msg.can_id,
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, trig_xml);
        }
        if let Some((file_idx, pos)) = sig_trigs_anchor
            && !sig_trigs_xml.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, sig_trigs_xml);
        }
        if let Some((file_idx, pos)) = pdu_trigs_anchor {
            let pdu_trig_xml = format!(
                r#"                    <PDU-TRIGGERING>
                      <SHORT-NAME>{f_short}PduTrigger</SHORT-NAME>
                      <I-PDU-PORT-REFS>
                        <I-PDU-PORT-REF DEST="I-PDU-PORT">{connector_path}/{f_short}PduPort</I-PDU-PORT-REF>
                      </I-PDU-PORT-REFS>
                      <I-PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_short}Pdu</I-PDU-REF>
                      <I-SIGNAL-TRIGGERINGS>
{pdu_sig_trig_refs}                      </I-SIGNAL-TRIGGERINGS>
                    </PDU-TRIGGERING>
"#
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, pdu_trig_xml);
        }
        if let Some((file_idx, pos)) = extract_elems_anchor {
            let frame_admin = build_frame_admin_data("          ", msg);
            let frame_and_pdu = format!(
                r#"{sig_elems_xml}        <CAN-FRAME>
          <SHORT-NAME>{f_short}Frame</SHORT-NAME>
{frame_admin}          <FRAME-LENGTH>{dlc}</FRAME-LENGTH>
          <PDU-TO-FRAME-MAPPINGS>
            <PDU-TO-FRAME-MAPPING>
              <SHORT-NAME>{f_short}PduMap</SHORT-NAME>
              <PACKING-BYTE-ORDER>MOST-SIGNIFICANT-BYTE-LAST</PACKING-BYTE-ORDER>
              <PDU-REF DEST="I-SIGNAL-I-PDU">/Extract/{f_short}Pdu</PDU-REF>
              <START-POSITION>0</START-POSITION>
            </PDU-TO-FRAME-MAPPING>
          </PDU-TO-FRAME-MAPPINGS>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
          <LENGTH>{dlc}</LENGTH>
          <I-SIGNAL-TO-PDU-MAPPINGS>
{pdu_sig_maps}          </I-SIGNAL-TO-PDU-MAPPINGS>
        </I-SIGNAL-I-PDU>
"#,
                dlc = msg.dlc,
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, frame_and_pdu);
        }
        if let Some((file_idx, pos)) = data_mappings_anchor
            && !sr_maps_xml.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, sr_maps_xml);
        }
        if let Some((file_idx, pos)) = echo_ports_anchor
            && !echo_ports_xml.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, echo_ports_xml);
        }
        if let Some((file_idx, pos)) = ecuc_pdus_anchor {
            let ecuc_pdu = format!(
                r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength</DEFINITION-REF>
                          <VALUE>{dlc}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef</DEFINITION-REF>
                          <VALUE-REF DEST="CAN-FRAME-TRIGGERING">{cluster_channel_path}/{f_short}Trigger</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
                dlc = msg.dlc,
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, ecuc_pdu);
        }
        if let Some((file_idx, pos)) = com_config_anchor {
            let com_dir = if receive { "RECEIVE" } else { "SEND" };
            let main_fn = if receive { "Rx" } else { "Tx" };
            let group_ref = if receive {
                r#"                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduGroupRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/RxGroup</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
"#
            } else {
                ""
            };
            let tx_sub = if receive {
                String::new()
            } else {
                format!(
                    r#"                  <SUB-CONTAINERS>
                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>Transmit</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxIPduUnusedAreasDefault</DEFINITION-REF>
                          <VALUE>0</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComMinimumDelayTime</DEFINITION-REF>
                          <VALUE>0</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <SUB-CONTAINERS>
                        <ECUC-CONTAINER-VALUE>
                          <SHORT-NAME>ModeTrue</SHORT-NAME>
                          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue</DEFINITION-REF>
                          <SUB-CONTAINERS>
                            <ECUC-CONTAINER-VALUE>
                              <SHORT-NAME>Periodic</SHORT-NAME>
                              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode</DEFINITION-REF>
                              <PARAMETER-VALUES>
                                <ECUC-TEXTUAL-PARAM-VALUE>
                                  <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode/ComTxModeMode</DEFINITION-REF>
                                  <VALUE>PERIODIC</VALUE>
                                </ECUC-TEXTUAL-PARAM-VALUE>
                                <ECUC-NUMERICAL-PARAM-VALUE>
                                  <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode/ComTxModeTimePeriod</DEFINITION-REF>
                                  <VALUE>{tx_period_s}</VALUE>
                                </ECUC-NUMERICAL-PARAM-VALUE>
                              </PARAMETER-VALUES>
                            </ECUC-CONTAINER-VALUE>
                          </SUB-CONTAINERS>
                        </ECUC-CONTAINER-VALUE>
                      </SUB-CONTAINERS>
                    </ECUC-CONTAINER-VALUE>
                  </SUB-CONTAINERS>
"#
                )
            };
            let com_block = format!(
                r#"{com_sigs_xml}                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Pdu</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection</DEFINITION-REF>
                      <VALUE>{com_dir}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalProcessing</DEFINITION-REF>
                      <VALUE>IMMEDIATE</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduType</DEFINITION-REF>
                      <VALUE>NORMAL</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-CHOICE-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduMainFunctionRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/{main_fn}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
{group_ref}{com_ipdu_sig_refs}                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
{tx_sub}                </ECUC-CONTAINER-VALUE>
"#
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, com_block);
        }
        if let Some((file_idx, pos)) = canif_config_anchor {
            let id_type = canif_id_type(receive, msg.extended, msg.fd);
            let canif_xml = if receive {
                format!(
                    r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId</DEFINITION-REF>
                      <VALUE>{id}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType</DEFINITION-REF>
                      <VALUE>{id_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduId</DEFINITION-REF>
                      <VALUE>{can_if_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadNotifyStatus</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength</DEFINITION-REF>
                      <VALUE>{dlc}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLengthCheck</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduReadData</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">{hrh_ref}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
                    id = msg.can_id,
                    dlc = msg.dlc,
                )
            } else {
                format!(
                    r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId</DEFINITION-REF>
                      <VALUE>{id}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType</DEFINITION-REF>
                      <VALUE>{id_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduId</DEFINITION-REF>
                      <VALUE>{can_if_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduReadNotifyStatus</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduType</DEFINITION-REF>
                      <VALUE>STATIC</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduTruncation</DEFINITION-REF>
                      <VALUE>false</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduBufferRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">{tx_buffer_ref}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
                    id = msg.can_id,
                )
            };
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, canif_xml);
        }
        if let Some((file_idx, pos)) = pdur_routes_anchor {
            let route_xml = format!(
                r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Source</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSourcePduHandleId</DEFINITION-REF>
                      <VALUE>{pdur_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduUpTxConf</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}Destination</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduHandleId</DEFINITION-REF>
                      <VALUE>{pdur_handle}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRTransmissionConfirmation</DEFINITION-REF>
                      <VALUE>true</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/EcuC/Config/Pdus/{f_short}Pdu</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{f_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath</DEFINITION-REF>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRSrcPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/{f_short}Source</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/PduR/Routes/{f_short}Destination</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#
            );
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, route_xml);
        }
        if let Some((file_idx, pos)) = rte_user_anchor
            && !rte_user_sigs_xml.is_empty()
        {
            patches
                .entry(file_idx)
                .or_default()
                .insert_at(pos, rte_user_sigs_xml);
        }
    }

    pub(super) fn emit_signal(
        &mut self,
        signal: &AddedSignal<'_>,
        receive: bool,
        pdu_path: &str,
        anchors: PduSignalAnchors,
        patches: &mut BTreeMap<usize, FilePatchSet>,
    ) {
        let SignalAnchors {
            port_instances_anchor,
            sig_trigs_anchor,
            extract_elems_anchor,
            data_mappings_anchor,
            echo_ports_anchor,
            com_config_anchor,
            rte_user_anchor,
        } = self.signal_anchors;
        let PduSignalAnchors {
            pdu_trig_sigs_anchor,
            pdu_sig_maps_anchor,
            com_ipdu_refs_anchor,
        } = anchors;
        let mut signal_xml = SignalXml::default();
        signal_xml.append(
            signal,
            receive,
            pdu_path,
            self.references,
            &mut self.periodic,
        );
        let SignalXml {
            port_xml,
            sig_trigs_xml,
            pdu_sig_trig_refs,
            pdu_sig_maps,
            sig_elems_xml,
            sr_maps_xml,
            echo_ports_xml,
            com_sigs_xml,
            com_ipdu_sig_refs,
            rte_user_sigs_xml,
        } = signal_xml;
        for (anchor, snippet) in [
            (port_instances_anchor, port_xml),
            (sig_trigs_anchor, sig_trigs_xml),
            (pdu_trig_sigs_anchor, pdu_sig_trig_refs),
            (pdu_sig_maps_anchor, pdu_sig_maps),
            (extract_elems_anchor, sig_elems_xml),
            (data_mappings_anchor, sr_maps_xml),
            (echo_ports_anchor, echo_ports_xml),
            (com_config_anchor, com_sigs_xml),
            (com_ipdu_refs_anchor, com_ipdu_sig_refs),
            (rte_user_anchor, rte_user_sigs_xml),
        ] {
            if let Some((file_idx, pos)) = anchor
                && !snippet.is_empty()
            {
                patches.entry(file_idx).or_default().insert_at(pos, snippet);
            }
        }
    }
}

#[derive(Default)]
struct SignalXml {
    port_xml: String,
    sig_trigs_xml: String,
    pdu_sig_trig_refs: String,
    pdu_sig_maps: String,
    sig_elems_xml: String,
    sr_maps_xml: String,
    echo_ports_xml: String,
    com_sigs_xml: String,
    com_ipdu_sig_refs: String,
    rte_user_sigs_xml: String,
}

impl SignalXml {
    fn append(
        &mut self,
        signal: &AddedSignal<'_>,
        receive: bool,
        pdu_path: &str,
        references: SignalReferences<'_>,
        periodic: &mut PeriodicAccesses,
    ) {
        let AddedSignal {
            short_name: s_short,
            signal: sig,
            scalar: meta,
            callback: cbk,
            grouped,
            group_timeout_ms,
        } = signal;
        let cbk = *cbk;
        let grouped = *grouped;
        let effective_timeout_ms = group_timeout_ms.unwrap_or(sig.timeout_ms);
        let SignalReferences {
            connector_path,
            cluster_channel_path,
            echo_swc_path,
            echo_instance_ref,
            root_composition_ref,
        } = references;
        let Self {
            port_xml,
            sig_trigs_xml,
            pdu_sig_trig_refs,
            pdu_sig_maps,
            sig_elems_xml,
            sr_maps_xml,
            echo_ports_xml,
            com_sigs_xml,
            com_ipdu_sig_refs,
            rte_user_sigs_xml,
        } = self;
        let iface = meta.interface_name;
        let dir = if receive { "IN" } else { "OUT" };
        if receive {
            let timeout_s = format_seconds(effective_timeout_ms);
            port_xml.push_str(&format!(
                r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_short}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>IN</COMMUNICATION-DIRECTION>
                  <FIRST-TIMEOUT>0</FIRST-TIMEOUT>
                  <TIMEOUT>{timeout_s}</TIMEOUT>
                </I-SIGNAL-PORT>
"#
            ));
        } else {
            port_xml.push_str(&format!(
                r#"                <I-SIGNAL-PORT>
                  <SHORT-NAME>{s_short}SignalPort</SHORT-NAME>
                  <COMMUNICATION-DIRECTION>OUT</COMMUNICATION-DIRECTION>
                </I-SIGNAL-PORT>
"#
            ));
        }

        sig_trigs_xml.push_str(&format!(
        r#"                    <I-SIGNAL-TRIGGERING>
                      <SHORT-NAME>{s_short}SignalTrigger</SHORT-NAME>
                      <I-SIGNAL-PORT-REFS>
                        <I-SIGNAL-PORT-REF DEST="I-SIGNAL-PORT">{connector_path}/{s_short}SignalPort</I-SIGNAL-PORT-REF>
                      </I-SIGNAL-PORT-REFS>
                      <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_short}Signal</I-SIGNAL-REF>
                    </I-SIGNAL-TRIGGERING>
"#
    ));

        pdu_sig_trig_refs.push_str(&format!(
        r#"                        <I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
                          <I-SIGNAL-TRIGGERING-REF DEST="I-SIGNAL-TRIGGERING">{cluster_channel_path}/{s_short}SignalTrigger</I-SIGNAL-TRIGGERING-REF>
                        </I-SIGNAL-TRIGGERING-REF-CONDITIONAL>
"#
    ));

        let order = if sig.big_endian {
            "MOST-SIGNIFICANT-BYTE-FIRST"
        } else {
            "MOST-SIGNIFICANT-BYTE-LAST"
        };
        pdu_sig_maps.push_str(&format!(
            r#"            <I-SIGNAL-TO-I-PDU-MAPPING>
              <SHORT-NAME>{s_short}Map</SHORT-NAME>
              <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/{s_short}Signal</I-SIGNAL-REF>
              <PACKING-BYTE-ORDER>{order}</PACKING-BYTE-ORDER>
              <START-POSITION>{start}</START-POSITION>
              <TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY>
            </I-SIGNAL-TO-I-PDU-MAPPING>
"#,
            start = sig.start_bit,
        ));

        let sig_admin = build_signal_admin_data("          ", sig);
        sig_elems_xml.push_str(&format!(
            r#"        <I-SIGNAL>
          <SHORT-NAME>{s_short}Signal</SHORT-NAME>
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
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_short}SystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <SYSTEM-SIGNAL>
          <SHORT-NAME>{s_short}SystemSignal</SHORT-NAME>
        </SYSTEM-SIGNAL>
"#,
            init = sig.initial_value,
            len = sig.bit_length,
            base = meta.base_name,
        ));

        if grouped {
            return;
        }

        let port_dest = if receive {
            "R-PORT-PROTOTYPE"
        } else {
            "P-PORT-PROTOTYPE"
        };
        sr_maps_xml.push_str(&format!(
        r#"                <SENDER-RECEIVER-TO-SIGNAL-MAPPING>
                  <COMMUNICATION-DIRECTION>{dir}</COMMUNICATION-DIRECTION>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{echo_instance_ref}</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_composition_ref}</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="{port_dest}">{echo_swc_path}/{s_short}</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{s_short}SystemSignal</SYSTEM-SIGNAL-REF>
                </SENDER-RECEIVER-TO-SIGNAL-MAPPING>
"#
    ));

        if receive {
            let timeout_s = format_seconds(sig.timeout_ms);
            echo_ports_xml.push_str(&format!(
            r#"            <R-PORT-PROTOTYPE>
              <SHORT-NAME>{s_short}</SHORT-NAME>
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
            init = sig.initial_value,
        ));
            periodic.rx.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>R{s_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">{echo_swc_path}/{s_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
        ));
        } else {
            echo_ports_xml.push_str(&format!(
            r#"            <P-PORT-PROTOTYPE>
              <SHORT-NAME>{s_short}</SHORT-NAME>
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
            init = sig.initial_value,
        ));
            periodic.tx.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>P{s_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="P-PORT-PROTOTYPE">{echo_swc_path}/{s_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#
        ));
        }

        let endian = if sig.big_endian {
            "BIG_ENDIAN"
        } else {
            "LITTLE_ENDIAN"
        };
        let timeout_params = if receive {
            let timeout_s = format_seconds(sig.timeout_ms);
            format!(
                r#"                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout</DEFINITION-REF>
                      <VALUE>{timeout_s}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout</DEFINITION-REF>
                      <VALUE>0</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComRxDataTimeoutAction</DEFINITION-REF>
                      <VALUE>NONE</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
"#
            )
        } else {
            String::new()
        };
        com_sigs_xml.push_str(&format!(
        r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{s_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition</DEFINITION-REF>
                      <VALUE>{start}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize</DEFINITION-REF>
                      <VALUE>{len}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType</DEFINITION-REF>
                      <VALUE>{com_type}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness</DEFINITION-REF>
                      <VALUE>{endian}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalInitValue</DEFINITION-REF>
                      <VALUE>{init}</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTransferProperty</DEFINITION-REF>
                      <VALUE>PENDING</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
{timeout_params}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSystemTemplateSystemSignalRef</DEFINITION-REF>
                      <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{s_short}Map</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                </ECUC-CONTAINER-VALUE>
"#,
        start = sig.start_bit,
        len = sig.bit_length,
        com_type = meta.com_enum,
        init = sig.initial_value,
    ));

        com_ipdu_sig_refs.push_str(&format!(
        r#"                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/{s_short}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
"#
    ));

        if receive && let Some(handle) = cbk {
            rte_user_sigs_xml.push_str(&format!(
            r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{s_short}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCbkHandleId</DEFINITION-REF>
                          <VALUE>{handle}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserSystemTemplateSystemSignalRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{s_short}Map</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Reception</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignal/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Timeout</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#
        ));
        }
    }
}

#[derive(Clone, Copy)]
struct GroupEmitTarget<'a> {
    receive: bool,
    pdu_path: &'a str,
    references: SignalReferences<'a>,
}

#[derive(Default)]
struct GroupTypesXml {
    elements: String,
    maps: String,
}

impl SignalXml {
    fn append_group(
        &mut self,
        group: &AddedSignalGroup<'_>,
        planned_sigs: &[AddedSignal<'_>],
        target: GroupEmitTarget<'_>,
        periodic: &mut PeriodicAccesses,
        group_types: &mut GroupTypesXml,
    ) {
        let GroupEmitTarget {
            receive,
            pdu_path,
            references,
        } = target;
        let signal_xml = self;
        let group_types_xml = &mut group_types.elements;
        let group_type_maps_xml = &mut group_types.maps;
        let g_short = &group.short_name;
        let app_rec = &group.app_record_name;
        let impl_rec = &group.impl_record_name;
        let iface = &group.interface_name;

        signal_xml.pdu_sig_maps.push_str(&format!(
            r#"            <I-SIGNAL-TO-I-PDU-MAPPING>
              <SHORT-NAME>{g_short}GroupMap</SHORT-NAME>
              <I-SIGNAL-GROUP-REF DEST="I-SIGNAL-GROUP">/Extract/{g_short}Group</I-SIGNAL-GROUP-REF>
              <TRANSFER-PROPERTY>PENDING</TRANSFER-PROPERTY>
            </I-SIGNAL-TO-I-PDU-MAPPING>
"#
        ));

        let mut sys_refs = String::new();
        let mut isig_refs = String::new();
        let mut rec_mappings = String::new();
        let mut app_fields = String::new();
        let mut impl_fields = String::new();
        let mut init_fields = String::new();
        let mut com_members_xml = String::new();

        for &idx in &group.member_indices {
            let member = &planned_sigs[idx];
            let m_short = &member.short_name;
            let sig = member.signal;
            let meta = member.scalar;
            let endian = if sig.big_endian {
                "BIG_ENDIAN"
            } else {
                "LITTLE_ENDIAN"
            };
            sys_refs.push_str(&format!(
            "            <SYSTEM-SIGNAL-REF DEST=\"SYSTEM-SIGNAL\">/Extract/{m_short}SystemSignal</SYSTEM-SIGNAL-REF>\n"
        ));
            isig_refs.push_str(&format!(
            "            <I-SIGNAL-REF DEST=\"I-SIGNAL\">/Extract/{m_short}Signal</I-SIGNAL-REF>\n"
        ));
            rec_mappings.push_str(&format!(
            r#"                      <SENDER-REC-RECORD-ELEMENT-MAPPING>
                        <IMPLEMENTATION-RECORD-ELEMENT-REF DEST="IMPLEMENTATION-DATA-TYPE-ELEMENT">/Types/{impl_rec}/{m_short}</IMPLEMENTATION-RECORD-ELEMENT-REF>
                        <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/{m_short}SystemSignal</SYSTEM-SIGNAL-REF>
                      </SENDER-REC-RECORD-ELEMENT-MAPPING>
"#
        ));
            app_fields.push_str(&format!(
                r#"            <APPLICATION-RECORD-ELEMENT>
              <SHORT-NAME>{m_short}</SHORT-NAME>
              <TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/Types/{app}</TYPE-TREF>
            </APPLICATION-RECORD-ELEMENT>
"#,
                app = meta.app_name,
            ));
            impl_fields.push_str(&format!(
            r#"            <IMPLEMENTATION-DATA-TYPE-ELEMENT>
              <SHORT-NAME>{m_short}</SHORT-NAME>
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
            native = meta.native,
        ));
            init_fields.push_str(&format!(
                r#"                      <NUMERICAL-VALUE-SPECIFICATION>
                        <VALUE>{init}</VALUE>
                      </NUMERICAL-VALUE-SPECIFICATION>
"#,
                init = sig.initial_value,
            ));
            com_members_xml.push_str(&format!(
            r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{m_short}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitPosition</DEFINITION-REF>
                          <VALUE>{start}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitSize</DEFINITION-REF>
                          <VALUE>{len}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalType</DEFINITION-REF>
                          <VALUE>{com_type}</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalEndianness</DEFINITION-REF>
                          <VALUE>{endian}</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                        <ECUC-TEXTUAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalInitValue</DEFINITION-REF>
                          <VALUE>{init}</VALUE>
                        </ECUC-TEXTUAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSystemTemplateSystemSignalRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{m_short}Map</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#,
            start = sig.start_bit,
            len = sig.bit_length,
            com_type = meta.com_enum,
            init = sig.initial_value,
        ));
        }

        let grp_admin = admin_data_block(
            "          ",
            &[
                ("sourceId", group.group.source_id.clone()),
                ("groupName", group.group.name.clone()),
                ("repetitions", group.group.repetitions.to_string()),
            ],
        );
        signal_xml.sig_elems_xml.push_str(&format!(
        r#"        <SYSTEM-SIGNAL-GROUP>
          <SHORT-NAME>{g_short}SystemGroup</SHORT-NAME>
          <SYSTEM-SIGNAL-REFS>
{sys_refs}          </SYSTEM-SIGNAL-REFS>
        </SYSTEM-SIGNAL-GROUP>
        <I-SIGNAL-GROUP>
          <SHORT-NAME>{g_short}Group</SHORT-NAME>
{grp_admin}          <I-SIGNAL-REFS>
{isig_refs}          </I-SIGNAL-REFS>
          <SYSTEM-SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/{g_short}SystemGroup</SYSTEM-SIGNAL-GROUP-REF>
        </I-SIGNAL-GROUP>
"#
    ));

        let port_dest = if receive {
            "R-PORT-PROTOTYPE"
        } else {
            "P-PORT-PROTOTYPE"
        };
        signal_xml.sr_maps_xml.push_str(&format!(
        r#"                <SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>
                  <DATA-ELEMENT-IREF>
                    <CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{echo_instance}</CONTEXT-COMPONENT-REF>
                    <CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_comp}</CONTEXT-COMPOSITION-REF>
                    <CONTEXT-PORT-REF DEST="{port_dest}">{echo_swc}/{g_short}</CONTEXT-PORT-REF>
                    <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                  </DATA-ELEMENT-IREF>
                  <SIGNAL-GROUP-REF DEST="SYSTEM-SIGNAL-GROUP">/Extract/{g_short}SystemGroup</SIGNAL-GROUP-REF>
                  <TYPE-MAPPING>
                    <SENDER-REC-RECORD-TYPE-MAPPING>
                      <RECORD-ELEMENT-MAPPINGS>
{rec_mappings}                      </RECORD-ELEMENT-MAPPINGS>
                    </SENDER-REC-RECORD-TYPE-MAPPING>
                  </TYPE-MAPPING>
                </SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING>
"#,
        echo_instance = references.echo_instance_ref,
        root_comp = references.root_composition_ref,
        echo_swc = references.echo_swc_path,
    ));

        if receive {
            let timeout_s = format_seconds(group.timeout_ms);
            signal_xml.echo_ports_xml.push_str(&format!(
            r#"            <R-PORT-PROTOTYPE>
              <SHORT-NAME>{g_short}</SHORT-NAME>
              <REQUIRED-COM-SPECS>
                <NONQUEUED-RECEIVER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <ALIVE-TIMEOUT>{timeout_s}</ALIVE-TIMEOUT>
                  <HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>
                  <HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE>
                  <INIT-VALUE>
                    <RECORD-VALUE-SPECIFICATION>
                      <FIELDS>
{init_fields}                      </FIELDS>
                    </RECORD-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-RECEIVER-COM-SPEC>
              </REQUIRED-COM-SPECS>
              <REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</REQUIRED-INTERFACE-TREF>
            </R-PORT-PROTOTYPE>
"#
        ));
            periodic.rx.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>R{g_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="R-PORT-PROTOTYPE">{echo_swc}/{g_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#,
            echo_swc = references.echo_swc_path,
        ));
        } else {
            signal_xml.echo_ports_xml.push_str(&format!(
            r#"            <P-PORT-PROTOTYPE>
              <SHORT-NAME>{g_short}</SHORT-NAME>
              <PROVIDED-COM-SPECS>
                <NONQUEUED-SENDER-COM-SPEC>
                  <DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</DATA-ELEMENT-REF>
                  <INIT-VALUE>
                    <RECORD-VALUE-SPECIFICATION>
                      <FIELDS>
{init_fields}                      </FIELDS>
                    </RECORD-VALUE-SPECIFICATION>
                  </INIT-VALUE>
                </NONQUEUED-SENDER-COM-SPEC>
              </PROVIDED-COM-SPECS>
              <PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Types/{iface}</PROVIDED-INTERFACE-TREF>
            </P-PORT-PROTOTYPE>
"#
        ));
            periodic.tx.push(format!(
            r#"                    <VARIABLE-ACCESS>
                      <SHORT-NAME>P{g_short}</SHORT-NAME>
                      <ACCESSED-VARIABLE>
                        <AUTOSAR-VARIABLE-IREF>
                          <PORT-PROTOTYPE-REF DEST="P-PORT-PROTOTYPE">{echo_swc}/{g_short}</PORT-PROTOTYPE-REF>
                          <TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/{iface}/Value</TARGET-DATA-PROTOTYPE-REF>
                        </AUTOSAR-VARIABLE-IREF>
                      </ACCESSED-VARIABLE>
                    </VARIABLE-ACCESS>
"#,
            echo_swc = references.echo_swc_path,
        ));
        }

        let timeout_params = if receive {
            let timeout_s = format_seconds(group.timeout_ms);
            format!(
                r#"                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComTimeout</DEFINITION-REF>
                      <VALUE>{timeout_s}</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-NUMERICAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComFirstTimeout</DEFINITION-REF>
                      <VALUE>0</VALUE>
                    </ECUC-NUMERICAL-PARAM-VALUE>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComRxDataTimeoutAction</DEFINITION-REF>
                      <VALUE>NONE</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
"#
            )
        } else {
            String::new()
        };
        signal_xml.com_sigs_xml.push_str(&format!(
        r#"                <ECUC-CONTAINER-VALUE>
                  <SHORT-NAME>{g_short}</SHORT-NAME>
                  <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup</DEFINITION-REF>
                  <PARAMETER-VALUES>
                    <ECUC-TEXTUAL-PARAM-VALUE>
                      <DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComTransferProperty</DEFINITION-REF>
                      <VALUE>PENDING</VALUE>
                    </ECUC-TEXTUAL-PARAM-VALUE>
{timeout_params}                  </PARAMETER-VALUES>
                  <REFERENCE-VALUES>
                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComSystemTemplateSignalGroupRef</DEFINITION-REF>
                      <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{g_short}GroupMap</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
                  </REFERENCE-VALUES>
                  <SUB-CONTAINERS>
{com_members_xml}                  </SUB-CONTAINERS>
                </ECUC-CONTAINER-VALUE>
"#
    ));
        signal_xml.com_ipdu_sig_refs.push_str(&format!(
        r#"                    <ECUC-REFERENCE-VALUE>
                      <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalGroupRef</DEFINITION-REF>
                      <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Com/Config/{g_short}</VALUE-REF>
                    </ECUC-REFERENCE-VALUE>
"#
    ));

        if receive && let Some(handle) = group.callback {
            signal_xml.rte_user_sigs_xml.push_str(&format!(
            r#"                    <ECUC-CONTAINER-VALUE>
                      <SHORT-NAME>{g_short}</SHORT-NAME>
                      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup</DEFINITION-REF>
                      <PARAMETER-VALUES>
                        <ECUC-NUMERICAL-PARAM-VALUE>
                          <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCbkHandleId</DEFINITION-REF>
                          <VALUE>{handle}</VALUE>
                        </ECUC-NUMERICAL-PARAM-VALUE>
                      </PARAMETER-VALUES>
                      <REFERENCE-VALUES>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserSystemTemplateSignalGroupRef</DEFINITION-REF>
                          <VALUE-REF DEST="I-SIGNAL-TO-I-PDU-MAPPING">{pdu_path}/{g_short}GroupMap</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Reception</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                        <ECUC-REFERENCE-VALUE>
                          <DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup/ComUserCallbackRef</DEFINITION-REF>
                          <VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Rte/ComUser/Callbacks/Timeout</VALUE-REF>
                        </ECUC-REFERENCE-VALUE>
                      </REFERENCE-VALUES>
                    </ECUC-CONTAINER-VALUE>
"#
        ));
        }

        group_types_xml.push_str(&format!(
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
"#
        ));
        group_type_maps_xml.push_str(&format!(
        r#"            <DATA-TYPE-MAP>
              <APPLICATION-DATA-TYPE-REF DEST="APPLICATION-RECORD-DATA-TYPE">/Types/{app_rec}</APPLICATION-DATA-TYPE-REF>
              <IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{impl_rec}</IMPLEMENTATION-DATA-TYPE-REF>
            </DATA-TYPE-MAP>
"#
    ));
    }
}
