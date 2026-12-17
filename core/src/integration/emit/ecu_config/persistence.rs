//! Emit block descriptors, ROM defaults and the host lifecycle that owns the image.
use super::super::outputs::ECU;
use super::super::{PlanDiagnostic, c_layout, outputs};
use crate::integration::inspect::dem::DemContract;
use crate::integration::inspect::persistence::PersistenceContract;

const FLS_PAGE: u64 = 32;
const FLS_SECTOR: u64 = 256;
const FEE_BANK_HEADER: u64 = 2 * FLS_PAGE;
const FEE_RECORD_OVERHEAD: u64 = 2 * FLS_PAGE;

fn round_up(bytes: u64, alignment: u64) -> u64 {
    bytes.div_ceil(alignment) * alignment
}

pub(super) fn emit(
    persistence: Option<&PersistenceContract>,
    dem: Option<&DemContract>,
    ecum_enabled: bool,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let blocks = persistence.map_or(&[][..], |config| &config.blocks);
    let mut rom_data = String::new();
    let mut ram_data = String::new();
    let mut descriptors = String::new();
    let mut slots = String::new();
    let mut live_bytes = 0;
    let mut count = 0;
    let mut max_slot = 1;
    let mut key = persistence
        .map_or(0, |config| config.configuration_id)
        .to_le_bytes()
        .to_vec();
    let bytes = |data: &[u8]| {
        data.iter()
            .map(|byte| format!("{byte}u"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    for (index, block) in blocks.iter().enumerate() {
        let length = block.rom.len();
        let slot_length = length + usize::from(block.crc_bytes);
        max_slot = max_slot.max(slot_length);
        rom_data.push_str(&format!(
            "static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 rom_{index}[{length}u] = {{ {} }};\n",
            bytes(&block.rom)
        ));
        let ram = if dem.is_some_and(|dem| dem.block_id == block.id) {
            "Dem_NvRam".to_owned()
        } else {
            ram_data.push_str(&format!(
                "static NVM_VAR_CLEARED uint8 ram_{index}[{length}u];\n"
            ));
            format!("ram_{index}")
        };
        let second = block.slot_b.unwrap_or(0);
        descriptors.push_str(&format!(
            "    {{ {}u, {}u, {second}u, {length}u, {}u, {ram}, rom_{index} }},\n",
            block.id, block.slot_a, block.crc_bytes
        ));
        for number in [Some(block.slot_a), block.slot_b].into_iter().flatten() {
            slots.push_str(&format!("    {{ {number}u, {slot_length}u }},\n"));
            live_bytes += FEE_RECORD_OVERHEAD + round_up(slot_length as u64, FLS_PAGE);
            count += 1;
        }
        for value in [block.id, block.slot_a, second, length as u16] {
            key.extend(value.to_le_bytes());
        }
        key.push(block.crc_bytes);
    }
    if let Some(dem) = dem {
        key.extend(dem.block_id.to_le_bytes());
        for event in &dem.events {
            key.extend(event.id.to_le_bytes());
            key.extend(event.dtc.to_le_bytes());
            key.push(event.confirmation);
        }
    }
    let dem_handle = dem.map_or_else(String::new, |config| {
        format!(
            "#define NVM_DEM_BLOCK_ID {}u /**< Block reserved for the Dem permanent RAM. */\n",
            config.block_id
        )
    });
    let block_count = blocks.len();
    let capacity = block_count.max(1);
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "NvM.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{dem_handle}#define NVM_RESULT_CAPACITY {capacity}u /**< Number of allocated per-block results. */
#define NVM_BLOCK_COUNT {block_count}u /**< Number of configured block descriptors. */
{types}/** Generated permanent RAM and physical slot association for one NvM block. */
typedef struct {{
    NvM_BlockIdType id; /**< Application block identifier. */
    uint16 slot_a; /**< First logical Fee block number. */
    uint16 slot_b; /**< Second logical Fee block number, or zero for NATIVE. */
    uint16 length; /**< Payload byte count. */
    uint8 crc_bytes; /**< Serialized checksum width. */
    uint8 *ram; /**< Permanent RAM for lifecycle reads and writes. */
    const uint8 *rom; /**< Configured defaults for recovery. */
}} NvM_BlockType;
{data}#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY];
/** Selected transfer workspace, generated to fit the largest Fee slot. */
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer;
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("NvM_Cfg.h", "NvM.h", "NVM")
            + &c_layout::release_check("NvM_Cfg.h", "NvM_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        types = c_layout::banner("Public Types"),
        data = c_layout::banner("Public Data"),
    );
    outputs.emit(
        ECU,
        "include/NvM_Cfg.h",
        c_layout::header("NVM_CFG_H", &header),
    )?;

    let mut source = format!(
        "/** @file NvM block storage and persistence lifecycle owned by the ECU task. */\n{}#include \"NvM_Cfg.h\"\n",
        c_layout::banner("Includes")
    );
    let config_start = c_layout::section("NVM", "NvM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true);
    let config_stop = c_layout::section("NVM", "NvM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false);
    if let Some(config) = persistence {
        if delivery_mode.is_config_only() {
            let dem_header = dem.map_or("", |_| "#include \"Dem_Cfg.h\"\n");
            source.push_str(&format!(
                r#"{dem_header}{private_data}#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
{ram_data}static NVM_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

{config_start}{rom_data}{config_stop}{public_data}{config_start}NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer = transfer_buffer;
NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {{
{descriptors}}};
{config_stop}"#,
                private_data = c_layout::banner("Private Data"),
                public_data = c_layout::banner("Public Data"),
            ));
            return outputs.emit(ECU, "src/NvM_PBcfg.c", source);
        }
        let blocks = config.blocks.len();
        let key_length = key.len();
        let key = bytes(&key);
        let page = FLS_PAGE;
        let sector = FLS_SECTOR;
        let padded_slot = round_up(max_slot as u64, page);
        let workspace = padded_slot.max(FEE_BANK_HEADER);
        // Fit two full sets of records plus an additional maximum-sized append.
        let bank_size = round_up(
            FEE_BANK_HEADER + 2 * live_bytes + FEE_RECORD_OVERHEAD + padded_slot,
            sector,
        );
        let image_size = u32::try_from(2 * bank_size).map_err(|_| {
            PlanDiagnostic::plan_premise("Fee flash image exceeds Fls address range")
        })?;
        // A scan and each slot request can each traverse a bank and perform a rotation.
        // The per-page allowance covers Fee dispatch, reads, page programs and sector erases.
        let budget = (count as u64 + 1) * (12 * (bank_size / page) + 16);
        let dem_header = dem.map_or("", |_| "#include \"Dem_Cfg.h\"\n");
        let pre_init = dem.map_or("", |_| "    Dem_PreInit();\n");
        let dem_init = dem.map_or("", |_| "    else {\n        Dem_Init(NULL_PTR);\n    }\n");
        let dem_shutdown = dem.map_or("", |_| {
            r#"        if (Ecu_DrainDemWrite() != E_OK) {
            return E_NOT_OK;
        }
        Dem_Shutdown();
"#
        });
        let dem_drain = dem.map_or(String::new(), |_| {
            format!(
                r#"static RTE_ECUM_CODE Std_ReturnType Ecu_DrainDemWrite(void)
{{
    Std_ReturnType status = E_NOT_OK;
    for (uint64 step = 0u; step < {budget}ull; ++step) {{
        NvM_RequestResultType result;
        if (NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result) != E_OK) {{
            break;
        }}
        if (result != NVM_REQ_PENDING) {{
            status = E_OK;
            break;
        }}
        NvM_MainFunction();
        Fee_MainFunction();
        Fls_MainFunction();
    }}
    return status;
}}

"#
            )
        });
        source.push_str(&format!(
            r#"#include "Crc.h"
#include "EcuM.h"
#include "Ecu_HostGoDown.h"
#include "Ecu_Target.h"
#include "Fee.h"
#include "Fls.h"
#include "Fls_HostSector.h"
#include "Fls_HostStoreControl.h"
{dem_header}{private_data}#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
{ram_data}static NVM_VAR_CLEARED uint8 image[{image_size}u];
static NVM_VAR_CLEARED uint8 fee_buffer[{workspace}u];
static NVM_VAR_CLEARED uint32 fee_index[{count}u];
static NVM_VAR_CLEARED Fee_ConfigType fee;
static NVM_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

{config_start}{rom_data}static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED Fee_BlockType slots[] = {{
{slots}}};
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED Fls_StorageType fls_storage = {{ image, NULL_PTR }};
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED Fls_ConfigType fls_config = {{
    {image_size}u, {sector}u, {page}u,
    {{ {sector}u, {page}u }}, {{ {sector}u, {page}u }},
    MEMIF_MODE_SLOW, NULL_PTR, NULL_PTR, &fls_storage
}};
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 layout_fields[] = {{ {key} }};
{config_stop}{public_data}{config_start}NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer = transfer_buffer;
NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {{
{descriptors}}};
{config_stop}{private_functions}#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"
static RTE_ECUM_CODE Std_ReturnType Ecu_PollPersistence(boolean reading)
{{
    Std_ReturnType status = E_NOT_OK;
    for (uint64 step = 0u; step < {budget}ull; ++step) {{
        NvM_RequestResultType result;
        NvM_MainFunction();
        Fee_MainFunction();
        Fls_MainFunction();
        if (NvM_GetErrorStatus(0u, &result) != E_OK) {{
            break;
        }}
        if (result != NVM_REQ_PENDING) {{
            status = (result == NVM_REQ_OK) ? E_OK : E_NOT_OK;
            if (reading && (status != E_OK)) {{
                status = E_OK;
                for (uint16 index = 0u; index < {blocks}u; ++index) {{
                    if ((NvM_GetErrorStatus(NvM_Blocks[index].id, &result) != E_OK) ||
                        ((result != NVM_REQ_OK) && (result != NVM_REQ_RESTORED_DEFAULTS))) {{
                        status = E_NOT_OK;
                        break;
                    }}
                }}
            }}
            break;
        }}
    }}
    return status;
}}

{dem_drain}#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"
{public_functions}#define ECUM_START_SEC_CODE
#include "EcuM_MemMap.h"
ECUM_CODE void {startup_symbol}(void)
{{
{pre_init}    const uint32 layout = Crc_CalculateCRC32(layout_fields, {key_length}u, 0u, TRUE);
    const Fee_ConfigType fee_config = {{
        slots, {count}u, 0u, {bank_size}u, {sector}u, {page}u, layout, fee_index, fee_buffer, {workspace}u
    }};
    fee = fee_config;
    Fls_Init(&fls_config);
    Fls_HostStoreLoad(image, {image_size}u);
    Fee_Init(&fee);
    NvM_Init(NULL_PTR);
    NvM_ReadAll();
    if (Ecu_PollPersistence(TRUE) != E_OK) {{
        ShutdownOS(E_OS_STATE);
    }}
{dem_init}}}
#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"
#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_ECUM_CODE Std_ReturnType Ecu_HostGoDown(StatusType reason)
{{
    Std_ReturnType status = E_OK;
    if (reason == E_OK) {{
{dem_shutdown}        NvM_WriteAll();
        status = Ecu_PollPersistence(FALSE);
        if (status == E_OK) {{
            status = Fls_HostStoreCommit();
        }}
    }}
    return status;
}}
#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"
"#,
            startup_symbol = if ecum_enabled { "Ecu_PersistenceStartupTwo" } else { "EcuM_StartupTwo" },
            private_data = c_layout::banner("Private Data"),
            public_data = c_layout::banner("Public Data"),
            private_functions = c_layout::banner("Private Functions"),
            public_functions = c_layout::banner("Public Functions & Callbacks"),
        ));
    } else {
        source.push_str(&format!("{}#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\nstatic NVM_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];\n#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\n{}{config_start}NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer = transfer_buffer;\nNVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {{{{0}}}};\n{config_stop}", c_layout::banner("Private Data"), c_layout::banner("Public Data")));
    }
    outputs.emit(ECU, "src/NvM_PBcfg.c", source)
}
