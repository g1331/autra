//! Emit block descriptors, ROM defaults and the host lifecycle that owns the image.
use super::super::outputs::ECU;
use super::super::{PlanDiagnostic, c_layout, outputs};
use crate::integration::inspect::persistence::PersistenceContract;

pub(super) fn emit(
    persistence: Option<&PersistenceContract>,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let blocks = persistence.map_or(&[][..], |config| &config.blocks);
    let mut rom_data = String::new();
    let mut ram_data = String::new();
    let mut descriptors = String::new();
    let mut slots = String::new();
    let mut offset = 0usize;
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
        ram_data.push_str(&format!(
            "static NVM_VAR_CLEARED uint8 ram_{index}[{length}u];\n"
        ));
        let second = block.slot_b.unwrap_or(0);
        descriptors.push_str(&format!(
            "    {{ {}u, {}u, {second}u, {length}u, {}u, ram_{index}, rom_{index} }},\n",
            block.id, block.slot_a, block.crc_bytes
        ));
        for number in [Some(block.slot_a), block.slot_b].into_iter().flatten() {
            slots.push_str(&format!(
                "    {{ {number}u, {offset}u, {slot_length}u }},\n"
            ));
            offset += slot_length + 1;
            count += 1;
        }
        for value in [block.id, block.slot_a, second, length as u16] {
            key.extend(value.to_le_bytes());
        }
        key.push(block.crc_bytes);
    }
    let block_count = blocks.len();
    let capacity = block_count.max(1);
    let header = format!(
        r#"#include "Std_Types.h"
#include "NvM.h"
#define NVM_RESULT_CAPACITY {capacity}u /**< Number of allocated per-block results. */
#define NVM_BLOCK_COUNT {block_count}u /**< Number of configured block descriptors. */
/** Generated permanent RAM and physical slot association for one NvM block. */
typedef struct {{
    NvM_BlockIdType id; /**< Application block identifier. */
    uint16 slot_a; /**< First logical Fee block number. */
    uint16 slot_b; /**< Second logical Fee block number, or zero for NATIVE. */
    uint16 length; /**< Payload byte count. */
    uint8 crc_bytes; /**< Serialized checksum width. */
    uint8 *ram; /**< Permanent RAM for lifecycle reads and writes. */
    const uint8 *rom; /**< Configured defaults for recovery. */
}} NvM_BlockType;
#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY];
/** Selected transfer workspace, generated to fit the largest Fee slot. */
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer;
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
"#
    );
    let header = header
        + &c_layout::release_check("NvM_Cfg.h", "NvM.h", "NVM")
        + &c_layout::release_check("NvM_Cfg.h", "NvM_MemMap.h", "MEMMAP");
    outputs.emit(
        ECU,
        "include/NvM_Cfg.h",
        c_layout::header("NVM_CFG_H", &header),
    )?;

    let mut source = String::from("#include \"NvM_Cfg.h\"\n");
    let config_start = c_layout::section("NVM", "NvM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true);
    let config_stop = c_layout::section("NVM", "NvM", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false);
    if let Some(config) = persistence {
        let blocks = config.blocks.len();
        let key_length = key.len();
        let key = bytes(&key);
        let budget = (blocks + 1) * 4 + 1;
        source.push_str(&format!(
            r#"#include "Crc.h"
#include "EcuM.h"
#include "Ecu_HostGoDown.h"
#include "Ecu_Target.h"
#include "Fee.h"
#include "Fee_HostStoreControl.h"

#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
{ram_data}static NVM_VAR_CLEARED uint8 image[{offset}u];
static NVM_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

{config_start}NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer = transfer_buffer;
{rom_data}
NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {{
{descriptors}}};

static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED Fee_BlockType slots[] = {{
{slots}}};
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED Fee_ConfigType fee = {{ slots, {count}u }};
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 layout_fields[] = {{ {key} }};
{config_stop}

#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"
static RTE_ECUM_CODE Std_ReturnType Ecu_PollPersistence(boolean reading)
{{
    Std_ReturnType status = E_NOT_OK;
    for (uint32 step = 0u; step < {budget}u; ++step) {{
        NvM_RequestResultType result;
        NvM_MainFunction();
        Fee_MainFunction();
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

RTE_ECUM_CODE void EcuM_StartupTwo(void)
{{
    const uint32 layout = Crc_CalculateCRC32(layout_fields, {key_length}u, 0u, TRUE);
    Fee_HostStoreLoad(image, {offset}u, layout);
    Fee_Init(&fee);
    NvM_Init(NULL_PTR);
    NvM_ReadAll();
    if (Ecu_PollPersistence(TRUE) != E_OK) {{
        ShutdownOS(E_OS_STATE);
    }}
    /* Dem_Init belongs here after the NvM RAM blocks are restored. */
}}

RTE_ECUM_CODE Std_ReturnType Ecu_HostGoDown(StatusType reason)
{{
    Std_ReturnType status = E_OK;
    if (reason == E_OK) {{
        /* Dem_Shutdown belongs here while the NvM RAM blocks are still writable. */
        NvM_WriteAll();
        status = Ecu_PollPersistence(FALSE);
        if (status == E_OK) {{
            status = Fee_HostStoreCommit();
        }}
    }}
    return status;
}}
#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"
"#
        ));
    } else {
        source.push_str(&format!("#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\nstatic NVM_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];\n#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\n{config_start}NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 * const NvM_TransferBuffer = transfer_buffer;\nNVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {{{{0}}}};\n{config_stop}"));
    }
    outputs.emit(ECU, "src/NvM_PBcfg.c", source)
}
