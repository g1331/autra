//! XCP uses the same validated address order for both the slave and the master.
use super::super::{
    PlanDescription, PlanDiagnostic, c_layout,
    outputs::{ECU, EcuOutputs},
};
use super::{
    communication::RoutingTables, configuration_data::row, network_management::append_route,
};
use crate::integration::inspect::{can_id::FD, xcp::XcpContract};

pub(super) fn emit(
    plan: &PlanDescription,
    x: &XcpContract,
    routing: &mut RoutingTables,
    out: &mut EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let rx = append_route(
        plan,
        routing,
        &x.rx.can_if_pdu,
        x.rx.can_id,
        x.rx.length,
        true,
    )?;
    let tx = append_route(
        plan,
        routing,
        &x.tx.can_if_pdu,
        x.tx.can_id,
        x.tx.length,
        false,
    )?;
    // Reserve a free internal PduR/LSduR handle independently of both CanIf and Xcp IDs.
    let used = plan
        .routes
        .iter()
        .flat_map(|r| [r.source_handle, r.destination_handle])
        .collect::<std::collections::BTreeSet<_>>();
    let max = plan
        .ecu_communication()?
        .pdu_id_type
        .maximum()
        .min(u32::from(u16::MAX));
    let bridge = (0..=max)
        .find(|v| !used.contains(&(*v as u16)))
        .ok_or_else(|| PlanDiagnostic::plan_premise("XcpPdu"))?;
    routing
        .ls_rx
        .push(row(&format!("{rx}, {bridge}u, &PduR_CanIfRxIndication")));
    routing.pd_rx.push(row(&format!(
        "{bridge}u, {}u, &Xcp_CanIfRxIndication, NULL_PTR, 0u",
        x.rx_id
    )));
    routing.pd_tx.push(row(&format!("PDUR_UP_XCP, {}u, PDUR_LO_LSDUR, {bridge}u, &LSduR_PduRTransmit, &Xcp_CanIfTxConfirmation, NULL_PTR",x.tx_id)));
    routing.ls_tx.push(row(&format!(
        "LSDUR_UP_PDUR, {bridge}u, {tx}, &PduR_CanIfTxConfirmation, NULL_PTR"
    )));
    let mut declarations = String::new();
    let mut storage = String::new();
    let mut regions = Vec::new();
    for r in &x.regions {
        let name = &r.symbol;
        let size = r.size;
        declarations += &format!("extern XCP_SEC_VAR_CLEARED uint8 {name}[{size}];\n");
        storage += &format!("XCP_SEC_VAR_CLEARED uint8 {name}[{size}];\n");
        let write = if r.writable {
            name.as_str()
        } else {
            "NULL_PTR"
        };
        regions.push(c_layout::Item::Row(vec![
            format!("{}u", r.address),
            format!("{size}u"),
            name.clone(),
            write.into(),
        ]));
    }
    let regions_table = c_layout::labeled_initializer(
        "static XCP_SEC_CONFIG_DATA const Xcp_MemoryRegionType Xcp_Regions[]",
        "",
        &regions,
        &["address", "size", "read", "write"],
    );
    let xcp_config = c_layout::labeled_initializer(
        "XCP_SEC_CONFIG_DATA const Xcp_ConfigType Xcp_Config",
        "",
        &[
            c_layout::Item::Value("Xcp_Regions".into()),
            c_layout::Item::Value(format!("{}u", x.regions.len())),
            c_layout::Item::Value(format!("{}u", x.rx_id)),
            c_layout::Item::Value(format!("{}u", x.tx_id)),
            c_layout::Item::Value(format!("{}u", x.rx.length)),
        ],
        &["regions", "count", "rx", "tx", "cto"],
    );
    let mut header =
        c_layout::banner("Includes") + "#include \"Xcp_Types.h\"\n#include \"MemMap_Version.h\"\n";
    header += &c_layout::banner("Version Checks");
    header += &c_layout::release_check("Xcp_Cfg.h", "Xcp_Types.h", "XCP");
    header += &c_layout::release_check("Xcp_Cfg.h", "Xcp_MemMap.h", "MEMMAP");
    header += &c_layout::banner("Public Macros");
    let det = if x.dev_error_detect {
        "STD_ON"
    } else {
        "STD_OFF"
    };
    header +=
        &format!("#define XCP_DEV_ERROR_DETECT {det} /**< ECUC_Xcp_00003: XcpDevErrorDetect. */\n");
    header += &c_layout::banner("Public Data");
    header += &format!(
        r#"#define XCP_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"
{declarations}#define XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"

#define XCP_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Xcp_MemMap.h"
extern XCP_SEC_CONFIG_DATA const Xcp_ConfigType Xcp_Config;
#define XCP_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Xcp_MemMap.h"
"#
    );
    out.emit(
        ECU,
        "include/Xcp_Cfg.h",
        c_layout::header("XCP_CFG_H", &header),
    )?;
    let source = format!(
        r#"{}#include "Xcp_Cfg.h"

{}{}{}#define XCP_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"
{storage}#define XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"

#define XCP_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Xcp_MemMap.h"
{regions_table}
{xcp_config}
#define XCP_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Xcp_MemMap.h"
"#,
        c_layout::banner("Includes"),
        c_layout::banner("Version Checks"),
        c_layout::release_check("Xcp_PBcfg.c", "Xcp_Cfg.h", "XCP"),
        c_layout::banner("Public Data"),
    );
    out.emit(ECU, "src/Xcp_PBcfg.c", source)?;
    out.emit(ECU, "generated/Xcp.a2l", a2l(x))
}

fn a2l(x: &XcpContract) -> String {
    let cto = x.rx.length;
    let mut text = format!(
        r#"ASAP2_VERSION 1 71
/begin PROJECT Autra "XCP on CAN"
  /begin MODULE Xcp "Static RAM"
    /begin MOD_COMMON ""
      BYTE_ORDER MSB_LAST
    /end MOD_COMMON
    /begin A2ML
      block "IF_DATA" taggedunion {{
        "XCP" taggedstruct {{
          block "PROTOCOL_LAYER" struct {{
            uint; uint; uint; uint; uint; uint; uint; uint; uchar; uint;
            enum {{ "BYTE_ORDER_MSB_LAST" = 0 }};
            enum {{ "ADDRESS_GRANULARITY_BYTE" = 1 }};
            taggedstruct {{
              ("OPTIONAL_CMD" enum {{
                "GET_COMM_MODE_INFO" = 251, "GET_ID" = 250,
                "SET_MTA" = 246, "UPLOAD" = 245, "SHORT_UPLOAD" = 244,
                "DOWNLOAD" = 240, "SHORT_DOWNLOAD" = 237
              }})*;
            }};
          }};
          block "XCP_ON_CAN" struct {{
            uint;
            taggedstruct {{
              "CAN_ID_MASTER" ulong;
              "CAN_ID_SLAVE" ulong;
              "MAX_DLC_REQUIRED";
            }};
          }};
        }};
      }};
    /end A2ML
    /begin IF_DATA XCP
      /begin PROTOCOL_LAYER
        0x0100 1000 1000 1000 1000 1000 1000 1000 {cto} {cto}
        BYTE_ORDER_MSB_LAST ADDRESS_GRANULARITY_BYTE
        OPTIONAL_CMD GET_COMM_MODE_INFO
        OPTIONAL_CMD GET_ID
        OPTIONAL_CMD SET_MTA
        OPTIONAL_CMD UPLOAD
        OPTIONAL_CMD SHORT_UPLOAD
        OPTIONAL_CMD DOWNLOAD
{}      /end PROTOCOL_LAYER
      /begin XCP_ON_CAN
        0x0100
        CAN_ID_MASTER 0x{:X}
        CAN_ID_SLAVE 0x{:X}
        MAX_DLC_REQUIRED
      /end XCP_ON_CAN
    /end IF_DATA
    /begin RECORD_LAYOUT ByteLayout
      FNC_VALUES 1 UBYTE ROW_DIR DIRECT
    /end RECORD_LAYOUT
"#,
        if cto > 8 {
            "        OPTIONAL_CMD SHORT_DOWNLOAD\n"
        } else {
            ""
        },
        x.rx.can_id & !FD,
        x.tx.can_id & !FD
    );
    for r in &x.regions {
        let name = &r.symbol;
        let address = r.address;
        let size = r.size;
        if r.writable {
            text += &format!(
                r#"    /begin CHARACTERISTIC {name} "" VAL_BLK 0x{address:08X} ByteLayout 0 NO_COMPU_METHOD 0 255
      MATRIX_DIM {size}
    /end CHARACTERISTIC
"#
            );
        } else {
            text += &format!(
                r#"    /begin MEASUREMENT {name} "" UBYTE NO_COMPU_METHOD 1 0 0 255
      ECU_ADDRESS 0x{address:08X}
      MATRIX_DIM {size}
    /end MEASUREMENT
"#
            );
        }
    }
    text += "  /end MODULE\n/end PROJECT\n";
    text
}
