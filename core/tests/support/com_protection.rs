//! Protected eight-byte logical I-PDUs with a 32-bit application value.
use super::mainline::{named, parameter, single_component_sources, xml_edit};
use autosar_config_core::integration::InputSource;

pub(crate) const PROFILES: [&str; 3] = [
    "E2E_P01_0123_0_8_1",
    "E2E_P02_00112233445566778899aabbccddeeff_0_8_1",
    "E2E_P05_0123_0_16_1",
];

pub(crate) fn sources(profile: &str) -> Vec<InputSource> {
    let mut inputs = single_component_sources();
    for (signal, pdu, frame, hook) in [
        ("RxValue", "RxValuePdu", "RxValueFrame", "FilterInput"),
        ("TxValue", "TxValuePdu", "TxValueFrame", "FilterOutput"),
    ] {
        parameter(&mut inputs, pdu, "PduLength", "8");
        parameter(&mut inputs, signal, "ComBitPosition", "32");
        xml_edit(
            &mut inputs,
            "extract.arxml",
            |n| named(n, "CAN-FRAME", frame),
            |s| s.replace("<FRAME-LENGTH>4", "<FRAME-LENGTH>8"),
        );
        xml_edit(
            &mut inputs,
            "extract.arxml",
            |n| named(n, "I-SIGNAL-I-PDU", pdu),
            |s| {
                let s = s
                    .replace("<LENGTH>4", "<LENGTH>8")
                    .replace("<START-POSITION>0", "<START-POSITION>32");
                if signal == "TxValue" {
                    s.replace("PENDING", "TRIGGERED")
                } else {
                    s
                }
            },
        );
        let name = if profile.is_empty() { hook } else { profile };
        xml_edit(
            &mut inputs,
            "ecuc.arxml",
            |n| {
                named(n, "ECUC-CONTAINER-VALUE", pdu)
                    && n.children()
                        .any(|c| c.text().is_some_and(|v| v.ends_with("/ComIPdu")))
            },
            |s| {
                s.replacen("<PARAMETER-VALUES>",&format!(r#"<PARAMETER-VALUES><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduCallout</DEFINITION-REF><VALUE>{name}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#),1)
            },
        );
    }
    for (owner, key, value) in [
        ("RxValue", "CanIfRxPduDataLength", "8"),
        ("TxValue", "ComTransferProperty", "TRIGGERED"),
        ("Periodic", "ComTxModeMode", "MIXED"),
        ("Periodic", "ComTxModeTimePeriod", "0.1"),
        ("Transmit", "ComMinimumDelayTime", "0.015"),
        ("Transmit", "ComTxIPduUnusedAreasDefault", "255"),
    ] {
        parameter(&mut inputs, owner, key, value);
    }
    xml_edit(
        &mut inputs,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "Periodic"),
        |s| {
            let path = "/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode";
            s.replace("</PARAMETER-VALUES>",&format!(r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{path}/ComTxModeNumberOfRepetitions</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">{path}/ComTxModeRepetitionPeriod</DEFINITION-REF><VALUE>0.01</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>"#))
        },
    );
    xml_edit(
        &mut inputs,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "Reception"),
        |s| {
            format!(
                "{s}{}",
                s.replace("Reception", "Acknowledged")
                    .replace("COM_RX_ACK", "COM_TX_ACK")
                    .replace("Rte_COMCbk", "Rte_COMCbkTAck")
            )
        },
    );
    xml_edit(
        &mut inputs,
        "ecuc.arxml",
        |n| {
            named(n, "ECUC-CONTAINER-VALUE", "RxValue")
                && n.children()
                    .any(|c| c.text().is_some_and(|v| v.ends_with("/ComUserSignal")))
        },
        |s| {
            let tx = s[..s.rfind("<ECUC-REFERENCE-VALUE>").unwrap()]
                .replace("RxValue", "TxValue")
                .replace("Reception", "Acknowledged")
                .replace(">17<", ">18<");
            format!("{s}{tx}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>")
        },
    );
    inputs
}

pub(crate) fn generate(
    output: &std::path::Path,
    scratch: &super::workspace::Scratch,
    target: autosar_config_core::target::BuildTarget,
    profile: &str,
) {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let plan =
        super::mainline::build(&sources(profile)).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let source = scratch.0.join("Protected.c");
    let code = r#"#include "Rte_Ingress.h"
#include "Rte_Com.h"
#include "Rte_Cfg.h"
#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
static struct {
    uint32 confirmations;
    uint32 previous;
} ingress_history Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void Ecu_ComTxAcknowledged(CbkHandleIdType handle)
{
    if (handle == RteConf_ComUserSignal_TxValue) {
        ++ingress_history.confirmations;
    }
}
@HOOKS@
Ingress_SEC_CODE void Ingress_Periodic(void)
{
    uint32 value = 0u;
    if ((Rte_Read_RxValue_Value(&value) == E_OK) && (value != ingress_history.previous)) {
        ingress_history.previous = value;
        (void)Rte_Write_TxValue_Value(value | (ingress_history.confirmations << 24u));
    }
}
Ingress_SEC_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType data)
{
    data[0] = 0u;
    data[1] = 0u;
    data[2] = 0u;
    data[3] = 0u;
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
"#;
    let hooks = if profile.is_empty() {
        r#"Ingress_SEC_CODE boolean FilterInput(PduIdType id, const PduInfoType *info)
{
    return (id < 255u) && (info->SduLength == 8u) && (info->SduDataPtr[4] != 9u);
}
Ingress_SEC_CODE boolean FilterOutput(PduIdType id, PduInfoType *info)
{
    info->SduDataPtr[0] = (uint8)id;
    return info->SduDataPtr[4] != 7u;
}"#
    } else {
        ""
    };
    std::fs::write(&source, code.replace("@HOOKS@", hooks)).unwrap();
    prepare_ecu_project_with_applications(
        &plan,
        target,
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: source,
        }],
    )
    .unwrap_or_else(|issues| panic!("{issues:#?}"))
    .generate(output)
    .unwrap();
}
