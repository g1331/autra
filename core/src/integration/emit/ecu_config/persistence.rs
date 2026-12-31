//! Emit MemIf, MemAcc, Fee, Fls, and NvM pre-compile configuration and host persistence lifecycle.
use super::super::outputs::ECU;
use super::super::{PlanDiagnostic, c_layout, outputs};
use crate::integration::inspect::dem::DemContract;
use crate::integration::inspect::persistence::{
    FeeBlockContract, FeeContract, FlsContract, MemAccAreaContract, MemAccContract,
    MemAccSubAreaContract, MemIfContract, PersistenceContract, StorageLowerContract,
};

fn std_switch(enabled: bool) -> &'static str {
    if enabled { "STD_ON" } else { "STD_OFF" }
}

fn c_bool(enabled: bool) -> &'static str {
    if enabled { "TRUE" } else { "FALSE" }
}

fn default_lower() -> StorageLowerContract {
    StorageLowerContract {
        memif: MemIfContract {
            dev_error_detect: true,
            number_of_devices: 1,
        },
        fee: FeeContract {
            dev_error_detect: true,
            polling_mode: true,
            virtual_page_size: 32,
            minimum_read_page_size: 32,
            address_area_id: 0,
            bank_size: 256,
            workspace_size: 64,
            blocks: vec![FeeBlockContract {
                number: 1,
                length: 1,
                immediate: false,
                write_cycles: 0,
            }],
            block_overhead: 64,
            page_overhead: 0,
        },
        memacc: MemAccContract {
            dev_error_detect: true,
            compare_api: true,
            areas: vec![MemAccAreaContract {
                area_id: 0,
                priority: 0,
                buffer_alignment: 32,
                notify_fee: false,
                sub_areas: vec![MemAccSubAreaContract {
                    logical_start: 0,
                    physical_start: 0,
                    number_of_sectors: 2,
                    sector_size: 256,
                    page_size: 32,
                    erase_retries: 0,
                    write_retries: 0,
                }],
            }],
        },
        fls: FlsContract {
            dev_error_detect: true,
            cancel_api: true,
            compare_api: true,
            blank_check_api: true,
            get_status_api: true,
            get_job_result_api: true,
            set_mode_api: true,
            erase_verification: false,
            write_verification: false,
            driver_index: 0,
            base_address: 0,
            total_size: 512,
            sector_size: 256,
            page_size: 32,
            default_mode: "MEMIF_MODE_SLOW",
            max_read_normal: 256,
            max_read_fast: 256,
            max_write_normal: 32,
            max_write_fast: 32,
        },
    }
}

fn emit_memif(
    memif: &MemIfContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "MemIf_Version.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define MEMIF_DEV_ERROR_DETECT {det} /**< ECUC_MemIf_00035: MemIfDevErrorDetect. */
#define MEMIF_VERSION_INFO_API STD_OFF /**< ECUC_MemIf_00032: MemIfVersionInfoApi. */
#define MEMIF_NUMBER_OF_DEVICES {devices}u /**< ECUC_MemIf_00033: MemIfNumberOfDevices. */
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("MemIf_Cfg.h", "MemIf_Version.h", "MEMIF")
            + &c_layout::release_check("MemIf_Cfg.h", "MemIf_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        det = std_switch(memif.dev_error_detect),
        devices = memif.number_of_devices,
    );
    outputs.emit(
        ECU,
        "include/MemIf_Cfg.h",
        c_layout::header("MEMIF_CFG_H", &header),
    )?;

    let cfg_start = c_layout::section("MEMIF", "MemIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true);
    let cfg_stop = c_layout::section("MEMIF", "MemIf", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false);
    let devices_table = c_layout::labeled_initializer(
        "static const MEMIF_SEC_CONFIG_DATA MemIf_DeviceConfigType memif_devices[MEMIF_NUMBER_OF_DEVICES]",
        "",
        &[c_layout::Item::Row(vec![
            "0u".into(),
            "Fee_Read".into(),
            "Fee_Write".into(),
            "Fee_Cancel".into(),
            "Fee_GetStatus".into(),
            "Fee_GetJobResult".into(),
            "Fee_InvalidateBlock".into(),
            "Fee_EraseImmediateBlock".into(),
        ])],
        &[
            "device_index",
            "read",
            "write",
            "cancel",
            "get_status",
            "get_job_result",
            "invalidate_block",
            "erase_immediate_block",
        ],
    );
    let source = format!(
        r#"/** @file Selected MemIf static device routing table. */
{includes}#include "MemIf_Cfg.h"
#include "MemIf.h"
#include "Fee.h"
{versions}{checks}{private_data}{cfg_start}{devices_table}
{cfg_stop}{public_data}{cfg_start}const MEMIF_SEC_CONFIG_DATA MemIf_ConfigType MemIf_Config = {{
    .devices = memif_devices,
    .device_count = MEMIF_NUMBER_OF_DEVICES,
    .dev_error_detect = {det_bool},
}};
{cfg_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("MemIf_PBcfg.c", "MemIf.h", "MEMIF")
            + &c_layout::release_check("MemIf_PBcfg.c", "Fee.h", "FEE")
            + &c_layout::release_check("MemIf_PBcfg.c", "MemIf_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        det_bool = c_bool(memif.dev_error_detect),
    );
    outputs.emit(ECU, "src/MemIf_PBcfg.c", source)
}

fn emit_memacc(
    memacc: &MemAccContract,
    fls: &FlsContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let area_count = memacc.areas.len().max(1);
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "MemAcc_Version.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define MEMACC_DEV_ERROR_DETECT {det} /**< ECUC_MemAcc_00005: MemAccDevErrorDetect. */
#define MEMACC_COMPARE_API {compare} /**< ECUC_MemAcc_00006: MemAccCompareApi. */
#define MEMACC_VERSION_INFO_API STD_OFF /**< ECUC_MemAcc_00002: MemAccVersionInfoApi disabled pending vendor ID. */
#define MEMACC_MEM_HW_INTERNAL 0u /**< Default host/internal Fls hardware instance identifier. */
#define MEMACC_MAX_ADDRESS_AREAS {area_count}u /**< Configured MemAcc address area capacity. */
#define MEMACC_AREA_COUNT {area_count}u /**< Number of configured MemAcc address areas. */
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("MemAcc_Cfg.h", "MemAcc_Version.h", "MEMACC")
            + &c_layout::release_check("MemAcc_Cfg.h", "MemAcc_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        det = std_switch(memacc.dev_error_detect),
        compare = std_switch(memacc.compare_api),
    );
    outputs.emit(
        ECU,
        "include/MemAcc_Cfg.h",
        c_layout::header("MEMACC_CFG_H", &header),
    )?;

    let mut sub_tables = String::new();
    let mut area_entries = Vec::new();
    for (idx, area) in memacc.areas.iter().enumerate() {
        let subs: Vec<c_layout::Item> = area
            .sub_areas
            .iter()
            .map(|sub| {
                let span = u64::from(sub.number_of_sectors) * u64::from(sub.sector_size);
                c_layout::Item::Row(vec![
                    format!("{}u", sub.logical_start),
                    format!("{}u", sub.physical_start),
                    format!("{span}u"),
                    format!("{}u", sub.sector_size),
                    format!("{}u", sub.page_size),
                    "1u".into(),
                    "MEMACC_MEM_HW_INTERNAL".into(),
                    format!("{}u", fls.driver_index),
                    format!("{}u", sub.erase_retries),
                    format!("{}u", sub.write_retries),
                    "TRUE".into(),
                    "NULL_PTR".into(),
                ])
            })
            .collect();
        sub_tables.push_str(&c_layout::labeled_initializer(
            &format!(
                "static const MEMACC_SEC_CONFIG_DATA MemAcc_SubAddressAreaConfigType memacc_cfg_sub_areas_{idx}[{}u]",
                area.sub_areas.len()
            ),
            "",
            &subs,
        &["logical_start", "physical_start", "length", "sector_size", "write_page_size", "read_page_size", "hw_id", "mem_instance_id", "erase_retries", "write_retries", "use_fls_backend", "driver"]));
        sub_tables.push('\n');
        let callback = if area.notify_fee {
            "Fee_MemAccJobEndNotification"
        } else {
            "NULL_PTR"
        };
        area_entries.push(c_layout::Item::Row(vec![
            format!("{}u", area.area_id),
            format!("{}u", area.priority),
            format!("{}u", area.buffer_alignment),
            callback.into(),
            format!("memacc_cfg_sub_areas_{idx}"),
            format!("{}u", area.sub_areas.len()),
        ]));
    }
    let areas_table = c_layout::labeled_initializer(
        "static const MEMACC_SEC_CONFIG_DATA MemAcc_AddressAreaConfigType memacc_cfg_areas[MEMACC_AREA_COUNT]",
        "",
        &area_entries,
        &[
            "area_id",
            "priority",
            "buffer_alignment",
            "job_end_notification",
            "sub_areas",
            "sub_area_count",
        ],
    );
    let cfg_start = c_layout::section("MEMACC", "MemAcc", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true);
    let cfg_stop = c_layout::section(
        "MEMACC",
        "MemAcc",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        false,
    );
    let fee_include = if memacc.areas.iter().any(|area| area.notify_fee) {
        "#include \"Fee.h\"\n"
    } else {
        ""
    };
    let fee_check = if memacc.areas.iter().any(|area| area.notify_fee) {
        c_layout::release_check("MemAcc_PBcfg.c", "Fee.h", "FEE")
    } else {
        String::new()
    };
    let source = format!(
        r#"/** @file Selected MemAcc address-area and sub-address-area configuration table. */
{includes}#include "MemAcc_Cfg.h"
#include "MemAcc.h"
{fee_include}{versions}{checks}{private_data}{cfg_start}{sub_tables}{areas_table}
{cfg_stop}{public_data}{cfg_start}const MEMACC_SEC_CONFIG_DATA MemAcc_ConfigType MemAcc_Config = {{
    .areas = memacc_cfg_areas,
    .area_count = MEMACC_AREA_COUNT,
}};
{cfg_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("MemAcc_PBcfg.c", "MemAcc.h", "MEMACC")
            + &fee_check
            + &c_layout::release_check("MemAcc_PBcfg.c", "MemAcc_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
    );
    outputs.emit(ECU, "src/MemAcc_PBcfg.c", source)
}

fn emit_fee(
    fee: &FeeContract,
    fls: &FlsContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let block_count = fee.blocks.len().max(1);
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "Fee_Version.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define FEE_DEV_ERROR_DETECT {det} /**< ECUC_Fee_00111: FeeDevErrorDetect. */
#define FEE_POLLING_MODE {polling} /**< ECUC_Fee_00114: FeePollingMode. */
#define FEE_VERSION_INFO_API STD_OFF /**< ECUC_Fee_00115: FeeVersionInfoApi. */
#define FEE_VIRTUAL_PAGE_SIZE {vpage}u /**< ECUC_Fee_00116: FeeVirtualPageSize. */
#define FEE_MINIMUM_READ_PAGE_SIZE {rpage}u /**< ECUC_Fee_00156: FeeMinimumReadPageSize. */
#define FEE_BLOCK_OVERHEAD {blk_oh}u /**< ECUC_Fee_00117: FeeBlockOverhead. */
#define FEE_PAGE_OVERHEAD {pg_oh}u /**< ECUC_Fee_00118: FeePageOverhead. */
#define FEE_BLOCK_COUNT {block_count}u /**< Configured Fee logical block count. */
#define FEE_ADDRESS_AREA_ID {area_id}u /**< Bound MemAcc address area identifier. */
#define FEE_BANK_SIZE {bank_size}u /**< Byte size of one Fee flash bank. */
#define FEE_WORKSPACE_SIZE {workspace}u /**< Byte size of the Fee aligned transfer buffer. */
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Fee_Cfg.h", "Fee_Version.h", "FEE")
            + &c_layout::release_check("Fee_Cfg.h", "Fee_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        det = std_switch(fee.dev_error_detect),
        polling = std_switch(fee.polling_mode),
        vpage = fee.virtual_page_size,
        rpage = fee.minimum_read_page_size,
        blk_oh = fee.block_overhead,
        pg_oh = fee.page_overhead,
        area_id = fee.address_area_id,
        bank_size = fee.bank_size,
        workspace = fee.workspace_size,
    );
    outputs.emit(
        ECU,
        "include/Fee_Cfg.h",
        c_layout::header("FEE_CFG_H", &header),
    )?;

    let block_rows: Vec<c_layout::Item> = fee
        .blocks
        .iter()
        .map(|block| {
            c_layout::Item::Row(vec![
                format!("{}u", block.number),
                format!("{}u", block.length),
                c_bool(block.immediate).into(),
                format!("{}u", block.write_cycles),
            ])
        })
        .collect();
    let blocks_table = c_layout::labeled_initializer(
        "static const FEE_SEC_CONFIG_DATA Fee_BlockType fee_blocks[FEE_BLOCK_COUNT]",
        "",
        &block_rows,
        &["number", "length", "immediate", "write_cycles"],
    );
    let var_start = c_layout::section("FEE", "Fee", "VAR_CLEARED_UNSPECIFIED", true);
    let var_stop = c_layout::section("FEE", "Fee", "VAR_CLEARED_UNSPECIFIED", false);
    let cfg_start = c_layout::section("FEE", "Fee", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true);
    let cfg_stop = c_layout::section("FEE", "Fee", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false);
    let source = format!(
        r#"/** @file Selected Fee block descriptors and pre-compile layout configuration. */
{includes}#include "Fee_Cfg.h"
#include "Fee.h"
{versions}{checks}{private_data}{var_start}static FEE_SEC_VAR_CLEARED uint32 fee_index[FEE_BLOCK_COUNT];
static FEE_SEC_VAR_CLEARED uint8 fee_buffer[FEE_WORKSPACE_SIZE];
{var_stop}{cfg_start}{blocks_table}
{cfg_stop}{public_data}{cfg_start}const FEE_SEC_CONFIG_DATA Fee_ConfigType Fee_Config = {{
    .blocks = fee_blocks,
    .count = FEE_BLOCK_COUNT,
    .base = 0u,
    .bank_size = FEE_BANK_SIZE,
    .sector_size = {sector}u,
    .page_size = FEE_VIRTUAL_PAGE_SIZE,
    .layout_id = 0u,
    .index = fee_index,
    .buffer = fee_buffer,
    .buffer_size = FEE_WORKSPACE_SIZE,
    .address_area_id = FEE_ADDRESS_AREA_ID,
    .nvm_job_end = NULL_PTR,
    .nvm_job_error = NULL_PTR,
}};
{cfg_stop}"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Fee_PBcfg.c", "Fee.h", "FEE")
            + &c_layout::release_check("Fee_PBcfg.c", "Fee_MemMap.h", "MEMMAP"),
        private_data = c_layout::banner("Private Data"),
        public_data = c_layout::banner("Public Data"),
        sector = fls.sector_size,
    );
    outputs.emit(ECU, "src/Fee_PBcfg.c", source)
}

fn emit_fls_cfg(
    fls: &FlsContract,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "Fls_Version.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}#define FLS_DEV_ERROR_DETECT {det} /**< ECUC_Fls_00287: FlsDevErrorDetect. */
#define FLS_CANCEL_API {cancel} /**< ECUC_Fls_00285: FlsCancelApi. */
#define FLS_COMPARE_API {compare} /**< ECUC_Fls_00286: FlsCompareApi. */
#define FLS_BLANK_CHECK_API {blank} /**< ECUC_Fls_00319: FlsBlankCheckApi. */
#define FLS_GET_JOB_RESULT_API {job_res} /**< ECUC_Fls_00289: FlsGetJobResultApi. */
#define FLS_GET_STATUS_API {status} /**< ECUC_Fls_00290: FlsGetStatusApi. */
#define FLS_SET_MODE_API {mode} /**< ECUC_Fls_00291: FlsSetModeApi. */
#define FLS_VERSION_INFO_API STD_OFF /**< ECUC_Fls_00293: FlsVersionInfoApi. */
#define FLS_ERASE_VERIFICATION_ENABLED {erase_v} /**< ECUC_Fls_00321: Erase verification. */
#define FLS_WRITE_VERIFICATION_ENABLED {write_v} /**< ECUC_Fls_00320: Write verification. */
#define FLS_DRIVER_INDEX {drv_idx}u /**< ECUC_Fls_00288: FlsDriverIndex. */
#define FLS_BASE_ADDRESS {base}u /**< ECUC_Fls_00169: FlsBaseAddress. */
#define FLS_TOTAL_SIZE {total}u /**< ECUC_Fls_00170: FlsTotalSize. */
#define FLS_SECTOR_SIZE {sector}u /**< ECUC_Fls_00282: FlsSectorSize. */
#define FLS_PAGE_SIZE {page}u /**< ECUC_Fls_00281: FlsPageSize. */
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("Fls_Cfg.h", "Fls_Version.h", "FLS")
            + &c_layout::release_check("Fls_Cfg.h", "Fls_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        det = std_switch(fls.dev_error_detect),
        cancel = std_switch(fls.cancel_api),
        compare = std_switch(fls.compare_api),
        blank = std_switch(fls.blank_check_api),
        job_res = std_switch(fls.get_job_result_api),
        status = std_switch(fls.get_status_api),
        mode = std_switch(fls.set_mode_api),
        erase_v = std_switch(fls.erase_verification),
        write_v = std_switch(fls.write_verification),
        drv_idx = fls.driver_index,
        base = fls.base_address,
        total = fls.total_size,
        sector = fls.sector_size,
        page = fls.page_size,
    );
    outputs.emit(
        ECU,
        "include/Fls_Cfg.h",
        c_layout::header("FLS_CFG_H", &header),
    )
}

pub(super) fn emit(
    persistence: Option<&PersistenceContract>,
    storage_lower: Option<&StorageLowerContract>,
    dem: Option<&DemContract>,
    ecum_enabled: bool,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    if delivery_mode.is_config_only() && persistence.is_none() && storage_lower.is_none() {
        return Ok(());
    }
    let synthesized;
    let lower = match storage_lower {
        Some(lower) => lower,
        None => {
            synthesized = default_lower();
            &synthesized
        }
    };
    emit_memif(&lower.memif, outputs)?;
    emit_memacc(&lower.memacc, &lower.fls, outputs)?;
    emit_fee(&lower.fee, &lower.fls, outputs)?;
    emit_fls_cfg(&lower.fls, outputs)?;

    let blocks = persistence.map_or(&[][..], |config| &config.blocks);
    let dev_error_detect = persistence.is_none_or(|c| c.dev_error_detect);
    let api_class = persistence.map_or(3u8, |c| c.api_config_class);
    let polling_mode = persistence.is_none_or(|c| c.polling_mode);
    let job_prioritization = persistence.is_some_and(|c| c.job_prioritization);
    let set_ram_block_status_api = persistence.is_none_or(|c| c.set_ram_block_status_api);
    let std_queue = persistence.map_or(4u16, |c| c.size_standard_job_queue.max(1));
    let imm_queue = persistence.map_or(1u16, |c| c.size_immediate_job_queue.max(1));
    let dataset_bits = persistence.map_or(1u8, |c| c.dataset_selection_bits);
    let dem_events = persistence.map(|c| &c.dem_events);
    let dem_reporting = dem_events.is_some_and(|e| e.any());
    let multi_cb = persistence
        .and_then(|c| c.multi_block_callback.as_deref())
        .unwrap_or("NULL_PTR");

    let mut rom_data = String::new();
    let mut ram_data = String::new();
    let mut descriptors = Vec::new();
    let mut extra_headers = std::collections::BTreeSet::new();
    let mut count = 0u64;
    let mut max_slot = 1usize;
    let mut key = persistence
        .map_or(0, |config| config.configuration_id)
        .to_le_bytes()
        .to_vec();
    for (index, block) in blocks.iter().enumerate() {
        let length = usize::from(block.length);
        let slot_length = length + usize::from(block.crc_bytes);
        max_slot = max_slot.max(slot_length);
        let rom_sym = if block.rom.is_empty() {
            "NULL_PTR".to_owned()
        } else {
            let rom_items: Vec<c_layout::Item> = block
                .rom
                .iter()
                .map(|byte| c_layout::Item::Value(format!("{byte}u")))
                .collect();
            rom_data.push_str(&c_layout::initializer(
                &format!(
                    "static const NVM_SEC_CONFIG_DATA uint8 rom_{index}[{}u]",
                    block.rom.len()
                ),
                "",
                &rom_items,
            ));
            rom_data.push('\n');
            format!("rom_{index}")
        };
        let ram = if dem.is_some_and(|dem| dem.block_id == block.id) {
            "Dem_NvRam".to_owned()
        } else {
            ram_data.push_str(&format!(
                "static NVM_SEC_VAR_CLEARED uint8 ram_{index}[{length}u];\n"
            ));
            format!("ram_{index}")
        };
        if let Some(hdr) = &block.header_include {
            extra_headers.insert(hdr.as_str());
        }
        let second = block.slot_b.unwrap_or(0);
        let single_cb = block.single_callback.as_deref().unwrap_or("NULL_PTR");
        let init_cb = block.init_callback.as_deref().unwrap_or("NULL_PTR");
        descriptors.push(c_layout::Item::Row(vec![
            format!("{}u", block.id),
            format!("{}u", block.slot_a),
            format!("{second}u"),
            format!("{length}u"),
            format!("{}u", block.crc_bytes),
            format!("{}u", block.device_index),
            block.management.into(),
            format!("{}u", block.nv_block_num),
            format!("{}u", block.rom_block_num),
            format!("{}u", block.priority),
            format!("{}u", block.max_read_retries),
            format!("{}u", block.max_write_retries),
            c_bool(block.write_prot).into(),
            c_bool(block.write_once).into(),
            c_bool(block.select_read_all).into(),
            c_bool(block.select_write_all).into(),
            c_bool(block.select_first_init_all).into(),
            c_bool(block.use_set_ram_block_status).into(),
            c_bool(block.auto_validation).into(),
            ram,
            rom_sym,
            single_cb.into(),
            init_cb.into(),
        ]));
        let retry_factor = 1u64
            + u64::from(block.max_read_retries)
            + u64::from(block.max_write_retries)
            + if block.slot_b.is_some() { 1u64 } else { 0u64 };
        count += u64::from(block.nv_block_num) * retry_factor;
        for value in [block.id, block.slot_a, second, block.length] {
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
    let api_class_macro = match api_class {
        1 => "NVM_API_CONFIG_CLASS_1",
        2 => "NVM_API_CONFIG_CLASS_2",
        _ => "NVM_API_CONFIG_CLASS_3",
    };
    let header = format!(
        r#"{includes}#include "Std_Types.h"
#include "NvM.h"
#include "MemMap_Version.h"
{versions}{checks}{macros}{dem_handle}#define NVM_DEV_ERROR_DETECT {det} /**< ECUC_NvM_00495: NvMDevErrorDetect. */
#define NVM_VERSION_INFO_API STD_OFF /**< ECUC_NvM_00505: NvMVersionInfoApi disabled pending vendor ID. */
#define NVM_API_CONFIG_CLASS {api_class_macro} /**< ECUC_NvM_00491: NvMApiConfigClass. */
#define NVM_JOB_PRIORITIZATION {prio} /**< ECUC_NvM_00498: NvMJobPrioritization. */
#define NVM_SET_RAM_BLOCK_STATUS_API {ram_status} /**< ECUC_NvM_00502: NvMSetRamBlockStatusApi. */
#define NVM_DEM_EVENT_REPORTING {dem_rep} /**< ECUC_NvM_00541: NvmDemEventParameterRefs. */
#define NVM_RESULT_CAPACITY {capacity}u /**< Number of allocated per-block results. */
#define NVM_BLOCK_COUNT {block_count}u /**< Number of configured block descriptors. */
#define NVM_SIZE_STANDARD_JOB_QUEUE {std_queue}u /**< ECUC_NvM_00504: NvMSizeStandardJobQueue. */
#define NVM_SIZE_IMMEDIATE_JOB_QUEUE {imm_queue}u /**< ECUC_NvM_00503: NvMSizeImmediateJobQueue. */
#define NVM_DATASET_SELECTION_BITS {dataset_bits}u /**< ECUC_NvM_00494: NvMDatasetSelectionBits. */
{data}#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
extern NVM_SEC_CONFIG_DATA const NvM_ConfigType NvM_Config;
extern NVM_SEC_CONFIG_DATA const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY];
/** Selected transfer workspace, generated to fit the largest Fee slot. */
extern NVM_SEC_CONFIG_DATA uint8 *const NvM_TransferBuffer;
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
"#,
        includes = c_layout::banner("Includes"),
        versions = c_layout::banner("Version Checks"),
        checks = c_layout::release_check("NvM_Cfg.h", "NvM.h", "NVM")
            + &c_layout::release_check("NvM_Cfg.h", "NvM_MemMap.h", "MEMMAP"),
        macros = c_layout::banner("Public Macros"),
        data = c_layout::banner("Public Data"),
        det = std_switch(dev_error_detect),
        prio = std_switch(job_prioritization),
        ram_status = std_switch(set_ram_block_status_api),
        dem_rep = std_switch(dem_reporting),
    );
    outputs.emit(
        ECU,
        "include/NvM_Cfg.h",
        c_layout::header("NVM_CFG_H", &header),
    )?;

    let dem_report_init = if let Some(ev) = dem_events
        && ev.any()
    {
        format!(
            "{{\n        .report = &Dem_SetEventStatus,\n        .loss_of_redundancy = {}u,\n        .integrity_failed = {}u,\n        .req_failed = {}u,\n        .write_protected = {}u,\n    }}",
            ev.loss_of_redundancy.unwrap_or(0),
            ev.integrity_failed.unwrap_or(0),
            ev.req_failed.unwrap_or(0),
            ev.write_protected.unwrap_or(0),
        )
    } else {
        "{\n        .report = NULL_PTR,\n        .loss_of_redundancy = 0u,\n        .integrity_failed = 0u,\n        .req_failed = 0u,\n        .write_protected = 0u,\n    }".to_owned()
    };
    let dem_event_include = if dem_reporting {
        "#include \"Dem.h\"\n"
    } else {
        ""
    };
    let extra_inc: String = extra_headers
        .iter()
        .map(|h| format!("#include \"{h}\"\n"))
        .collect();
    let nvm_config_def = format!(
        r#"const NVM_SEC_CONFIG_DATA NvM_ConfigType NvM_Config = {{
    .blocks = NvM_Blocks,
    .block_count = NVM_BLOCK_COUNT,
    .transfer_buffer = transfer_buffer,
    .dataset_selection_bits = NVM_DATASET_SELECTION_BITS,
    .polling_mode = {},
    .job_prioritization = {},
    .multi_callback = {multi_cb},
    .dem = {dem_report_init},
}};
"#,
        c_bool(polling_mode),
        c_bool(job_prioritization),
    );
    if descriptors.is_empty() {
        // Capacity is at least one even when NVM_BLOCK_COUNT is zero.
        descriptors.push(c_layout::Item::Row(vec![
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "NVM_BLOCK_NATIVE".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "0u".into(),
            "FALSE".into(),
            "FALSE".into(),
            "FALSE".into(),
            "FALSE".into(),
            "FALSE".into(),
            "FALSE".into(),
            "FALSE".into(),
            "NULL_PTR".into(),
            "NULL_PTR".into(),
            "NULL_PTR".into(),
            "NULL_PTR".into(),
        ]));
    }
    let nvm_blocks_def = c_layout::labeled_initializer(
        "NVM_SEC_CONFIG_DATA const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY]",
        "",
        &descriptors,
        &[
            "id",
            "slot_a",
            "slot_b",
            "length",
            "crc_bytes",
            "device_index",
            "management",
            "nv_block_num",
            "rom_block_num",
            "priority",
            "max_read_retries",
            "max_write_retries",
            "write_prot",
            "write_once",
            "select_read_all",
            "select_write_all",
            "select_first_init_all",
            "use_set_ram_block_status",
            "auto_validation",
            "ram",
            "rom",
            "single_callback",
            "init_callback",
        ],
    );

    let mut source = format!(
        "/** @file NvM block storage and persistence lifecycle owned by the ECU task. */\n#define RTE_CORE\n{}#include \"NvM_Cfg.h\"\n{dem_event_include}{extra_inc}",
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
{ram_data}static NVM_SEC_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

{config_start}{rom_data}{config_stop}{public_data}{config_start}NVM_SEC_CONFIG_DATA uint8 *const NvM_TransferBuffer = transfer_buffer;
{nvm_blocks_def}
{nvm_config_def}{config_stop}"#,
                private_data = c_layout::banner("Private Data"),
                public_data = c_layout::banner("Public Data"),
            ));
            return outputs.emit(ECU, "src/NvM_PBcfg.c", source);
        }
        let blocks = config.blocks.len();
        let key_length = key.len();
        let key_items: Vec<c_layout::Item> = key
            .iter()
            .map(|byte| c_layout::Item::Value(format!("{byte}u")))
            .collect();
        let layout_fields_def = c_layout::initializer(
            "static const NVM_SEC_CONFIG_DATA uint8 layout_fields[]",
            "",
            &key_items,
        );
        let page = u64::from(lower.fls.page_size);
        let sector = u64::from(lower.fls.sector_size);
        let bank_size = u64::from(lower.fee.bank_size);
        let image_size = lower.fls.total_size;
        // A scan and each slot request can each traverse a bank and perform a rotation.
        // The per-page allowance covers Fee dispatch, MemAcc arbitration, reads, writes, retries and repair.
        let budget = (count + 1) * (16 * (bank_size / page) + 32);
        let (dem_header, pre_init, dem_init) = match dem {
            Some(d) if d.fim.is_some() => (
                "#include \"Dem_Cfg.h\"\n#include \"FiM.h\"\n",
                "    Dem_PreInit();\n",
                "    else\n    {\n        FiM_Init(NULL_PTR);\n        Dem_Init(NULL_PTR);\n    }\n",
            ),
            Some(_) => (
                "#include \"Dem_Cfg.h\"\n",
                "    Dem_PreInit();\n",
                "    else\n    {\n        Dem_Init(NULL_PTR);\n    }\n",
            ),
            None => ("", "", ""),
        };
        let dem_shutdown = dem.map_or("", |_| {
            r#"        if (Ecu_DrainDemWrite() != E_OK)
        {
            return E_NOT_OK;
        }
        Dem_Shutdown();
"#
        });
        let dem_drain = dem.map_or(String::new(), |_| {
            format!(
                r#"static RTE_ECUM_SEC_CODE Std_ReturnType Ecu_DrainDemWrite(void)
{{
    Std_ReturnType status = E_NOT_OK;
    for (uint64 step = 0u; step < {budget}ull; ++step)
    {{
        NvM_RequestResultType result;
        if (NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result) != E_OK)
        {{
            break;
        }}
        if (result != NVM_REQ_PENDING)
        {{
            status = E_OK;
            break;
        }}
        NvM_MainFunction();
        Fee_MainFunction();
        MemAcc_MainFunction();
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
#include "MemAcc.h"
#include "SchM_MemAcc.h"
{dem_header}{private_data}#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
{ram_data}static NVM_SEC_VAR_CLEARED uint8 image[{image_size}u];
static NVM_SEC_VAR_CLEARED Fee_ConfigType fee;
static NVM_SEC_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

{config_start}{rom_data}static const NVM_SEC_CONFIG_DATA Fls_StorageType fls_storage = {{.image = image, .backing_file = NULL_PTR}};
static const NVM_SEC_CONFIG_DATA Fls_ConfigType fls_config = {{
    .total_size = {image_size}u,
    .sector_size = {sector}u,
    .page_size = {page}u,
    .slow = {{.read = {max_read_normal}u, .write = {max_write_normal}u}},
    .fast = {{.read = {max_read_fast}u, .write = {max_write_fast}u}},
    .default_mode = {default_mode},
    .job_end = MemAcc_MainFunction,
    .job_error = MemAcc_MainFunction,
    .storage = &fls_storage,
}};
{layout_fields_def}
{config_stop}{public_data}{config_start}NVM_SEC_CONFIG_DATA uint8 *const NvM_TransferBuffer = transfer_buffer;
{nvm_blocks_def}
{nvm_config_def}{config_stop}{private_functions}#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"
static RTE_ECUM_SEC_CODE Std_ReturnType Ecu_PollPersistence(boolean reading)
{{
    Std_ReturnType status = E_NOT_OK;
    for (uint64 step = 0u; step < {budget}ull; ++step)
    {{
        NvM_RequestResultType result;
        NvM_MainFunction();
        Fee_MainFunction();
        MemAcc_MainFunction();
        Fls_MainFunction();
        if (NvM_GetErrorStatus(0u, &result) != E_OK)
        {{
            break;
        }}
        if (result != NVM_REQ_PENDING)
        {{
            status = (result == NVM_REQ_OK) ? E_OK : E_NOT_OK;
            if (reading && (status != E_OK))
            {{
                status = E_OK;
                for (uint16 index = 0u; index < {blocks}u; ++index)
                {{
                    if ((NvM_GetErrorStatus(NvM_Blocks[index].id, &result) != E_OK) ||
                        ((result != NVM_REQ_OK) && (result != NVM_REQ_RESTORED_DEFAULTS) &&
                         (result != NVM_REQ_BLOCK_SKIPPED)))
                    {{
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
ECUM_SEC_CODE void {startup_symbol}(void)
{{
{pre_init}    fee = Fee_Config;
    fee.layout_id = Crc_CalculateCRC32(layout_fields, {key_length}u, 0u, TRUE);
    Fls_Init(&fls_config);
    Fls_HostStoreLoad(image, {image_size}u);
    MemAcc_Init(&MemAcc_Config);
    Fee_Init(&fee);
    NvM_Init(NULL_PTR);
    NvM_ReadAll();
    if (Ecu_PollPersistence(TRUE) != E_OK)
    {{
        ShutdownOS(E_OS_STATE);
    }}
{dem_init}}}
#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"
#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_ECUM_SEC_CODE Std_ReturnType Ecu_HostGoDown(StatusType reason)
{{
    Std_ReturnType status = E_OK;
    if (reason == E_OK)
    {{
{dem_shutdown}        NvM_WriteAll();
        status = Ecu_PollPersistence(FALSE);
        if (status == E_OK)
        {{
            status = Fls_HostStoreCommit();
        }}
    }}
    return status;
}}
#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"
"#,
            startup_symbol = if ecum_enabled { "Ecu_PersistenceStartupTwo" } else { "EcuM_StartupTwo" },
            max_read_normal = lower.fls.max_read_normal,
            max_write_normal = lower.fls.max_write_normal,
            max_read_fast = lower.fls.max_read_fast,
            max_write_fast = lower.fls.max_write_fast,
            default_mode = lower.fls.default_mode,
            private_data = c_layout::banner("Private Data"),
            public_data = c_layout::banner("Public Data"),
            private_functions = c_layout::banner("Private Functions"),
            public_functions = c_layout::banner("Public Functions & Callbacks"),
        ));
    } else {
        source.push_str(&format!("{}#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\nstatic NVM_SEC_VAR_CLEARED uint8 transfer_buffer[{max_slot}u];\n#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"NvM_MemMap.h\"\n{}{config_start}NVM_SEC_CONFIG_DATA uint8 *const NvM_TransferBuffer = transfer_buffer;\n{nvm_blocks_def}\n{nvm_config_def}{config_stop}", c_layout::banner("Private Data"), c_layout::banner("Public Data")));
    }
    outputs.emit(ECU, "src/NvM_PBcfg.c", source)
}
