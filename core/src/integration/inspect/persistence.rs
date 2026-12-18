//! Pre-compile configuration for the R24-11 host-emulated storage chain:
//! NvM -> MemIf -> Fee -> MemAcc -> Fls.
use super::graph::Graph;
use super::schedule::{definition_is, value};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(in crate::integration) const LOWER_PARAMETERS: &str = "
MemIfDevErrorDetect MemIfVersionInfoApi MemIfNumberOfDevices
FeeDevErrorDetect FeeMainFunctionPeriod FeeMinimumReadPageSize FeeNvmJobEndNotification
FeeNvmJobErrorNotification FeePollingMode FeeVersionInfoApi FeeVirtualPageSize
FeeBlockNumber FeeBlockSize FeeImmediateData FeeNumberOfWriteCycles
FeeBlockOverhead FeePageOverhead
MemAcc64BitSupport MemAccCompareApi MemAccDevErrorDetect MemAccMainFunctionPeriod
MemAccPublicCddHeaderFile MemAccAddressAreaId MemAccAddressAreaPriority
MemAccBufferAlignmentValue MemAccJobEndNotificationName MemAccLogicalStartAddress
MemAccNumberOfEraseRetries MemAccNumberOfSectors MemAccNumberOfWriteRetries
MemAccSectorOffset MemAccUseEraseBurst MemAccUseWriteBurst MemAccMSynchronizationGroupId
FlsAcErase FlsAcWrite FlsDefaultMode FlsJobEndNotification FlsJobErrorNotification
FlsMaxReadFastMode FlsMaxReadNormalMode FlsMaxWriteFastMode FlsMaxWriteNormalMode
FlsProtection FlsNumberOfSectors FlsPageSize FlsSectorSize FlsSectorStartaddress
FlsAcLoadOnJobStart FlsBaseAddress FlsBlankCheckApi FlsCancelApi FlsCompareApi
FlsDevErrorDetect FlsDriverIndex FlsEraseVerificationEnabled FlsGetJobResultApi
FlsGetStatusApi FlsMainFunctionPeriod FlsSetModeApi FlsTimeoutSupervisionEnabled
FlsTotalSize FlsUseInterrupts FlsVersionInfoApi FlsWriteVerificationEnabled
FlsAcLocationErase FlsAcLocationWrite FlsAcSizeErase FlsAcSizeWrite FlsErasedValue
FlsEraseTime FlsExpectedHwId FlsSpecifiedEraseCycles FlsWriteTime";

pub(in crate::integration) const LOWER_REFERENCES: &str = "
FeeBufferAlignmentValue FeeMemAccAddressArea MemAccSectorBatchRef
MemAccMSynchronizationSubAddressAreaRef FlsSpiReference FlsEcucPartitionRef";

const DEFAULT_FLS_PAGE: u32 = 32;
const DEFAULT_FLS_SECTOR: u32 = 256;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PersistenceContract {
    pub configuration_id: u16,
    pub blocks: Vec<Block>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Block {
    pub id: u16,
    pub slot_a: u16,
    pub slot_b: Option<u16>,
    pub crc_bytes: u8,
    pub rom: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct StorageLowerContract {
    pub memif: MemIfContract,
    pub fee: FeeContract,
    pub memacc: MemAccContract,
    pub fls: FlsContract,
}

#[derive(Clone, Debug)]
pub struct MemIfContract {
    pub dev_error_detect: bool,
    pub number_of_devices: u8,
}

#[derive(Clone, Debug)]
pub struct FeeBlockContract {
    pub number: u16,
    pub length: u16,
    pub immediate: bool,
    pub write_cycles: u32,
}

#[derive(Clone, Debug)]
pub struct FeeContract {
    pub dev_error_detect: bool,
    pub polling_mode: bool,
    pub virtual_page_size: u16,
    pub minimum_read_page_size: u16,
    pub address_area_id: u16,
    pub bank_size: u32,
    pub workspace_size: u32,
    pub blocks: Vec<FeeBlockContract>,
    pub block_overhead: u16,
    pub page_overhead: u16,
}

#[derive(Clone, Debug)]
pub struct MemAccSubAreaContract {
    pub logical_start: u32,
    pub physical_start: u32,
    pub number_of_sectors: u32,
    pub sector_size: u32,
    pub page_size: u32,
    pub erase_retries: u8,
    pub write_retries: u8,
}

#[derive(Clone, Debug)]
pub struct MemAccAreaContract {
    pub area_id: u16,
    pub priority: u16,
    pub buffer_alignment: u8,
    pub notify_fee: bool,
    pub sub_areas: Vec<MemAccSubAreaContract>,
}

#[derive(Clone, Debug)]
pub struct MemAccContract {
    pub dev_error_detect: bool,
    pub compare_api: bool,
    pub areas: Vec<MemAccAreaContract>,
}

#[derive(Clone, Debug)]
pub struct FlsContract {
    pub dev_error_detect: bool,
    pub cancel_api: bool,
    pub compare_api: bool,
    pub blank_check_api: bool,
    pub get_status_api: bool,
    pub get_job_result_api: bool,
    pub set_mode_api: bool,
    pub erase_verification: bool,
    pub write_verification: bool,
    pub driver_index: u8,
    pub base_address: u32,
    pub total_size: u32,
    pub sector_size: u32,
    pub page_size: u32,
    pub default_mode: &'static str,
    pub max_read_normal: u32,
    pub max_read_fast: u32,
    pub max_write_normal: u32,
    pub max_write_fast: u32,
}

fn round_up(bytes: u64, alignment: u64) -> u64 {
    bytes.div_ceil(alignment) * alignment
}

fn invalid_nvm(graph: &Graph, object: usize) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        object,
        DiagnosticCategory::Input,
        "NVM_CONFIGURATION",
        crate::product_message!("backend.integration.persistence.invalid_configuration"),
        crate::product_message!("backend.integration.persistence.configure_device_and_blocks"),
    )]
}

fn invalid_lower(graph: &Graph, object: usize, code: &'static str) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        object,
        DiagnosticCategory::Unsupported,
        code,
        crate::product_message!("backend.integration.persistence.invalid_lower_storage"),
        crate::product_message!("backend.integration.persistence.configure_lower_storage"),
    )]
}

fn parse_bool(graph: &Graph, index: usize, key: &str) -> Option<bool> {
    match value(graph, index, key, false) {
        Some("true" | "1") => Some(true),
        Some("false" | "0") => Some(false),
        _ => None,
    }
}

fn parse_u32(graph: &Graph, index: usize, key: &str) -> Option<u32> {
    value(graph, index, key, false).and_then(crate::definitions::unsigned_integer)
}

fn parse_u16(graph: &Graph, index: usize, key: &str) -> Option<u16> {
    value(graph, index, key, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|number| u16::try_from(number).ok())
}

fn parse_u8(graph: &Graph, index: usize, key: &str) -> Option<u8> {
    value(graph, index, key, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|number| u8::try_from(number).ok())
}

fn parse_positive_float(graph: &Graph, index: usize, key: &str, min: f64) -> Option<f64> {
    value(graph, index, key, false)
        .and_then(|raw| raw.parse::<f64>().ok())
        .filter(|val| val.is_finite() && *val >= min)
}

fn direct_containers(graph: &Graph, parent: usize, wrapper: &str, kind: &str) -> Vec<usize> {
    let mut found = Vec::new();
    for group in graph.children(parent, wrapper) {
        for &child in &graph.elements[group].children {
            if graph.elements[child].tag == "ECUC-CONTAINER-VALUE"
                && definition_is(graph, child, kind)
            {
                found.push(child);
            }
        }
    }
    found
}

fn inspect_memif(
    graph: &Graph,
    module: Option<usize>,
) -> Result<MemIfContract, Vec<PlanDiagnostic>> {
    let Some(module) = module else {
        return Ok(MemIfContract {
            dev_error_detect: true,
            number_of_devices: 1,
        });
    };
    let all = graph.descendants(module, "ECUC-CONTAINER-VALUE");
    let generals = direct_containers(graph, module, "CONTAINERS", "MemIfGeneral");
    if generals.len() != 1 || all.len() != 1 {
        return Err(invalid_lower(graph, module, "MEMIF_CONFIGURATION"));
    }
    let general = generals[0];
    // Rejects: ECUC_MemIf_00032 => ECUC_MemIf_00032
    if parse_bool(graph, general, "MemIfVersionInfoApi") == Some(true) {
        return Err(invalid_lower(graph, general, "MEMIF_CONFIGURATION"));
    }
    let dev_error_detect = parse_bool(graph, general, "MemIfDevErrorDetect").unwrap_or(false);
    // Rejects: ECUC_MemIf_00033 => ECUC_MemIf_00033
    let number_of_devices = parse_u8(graph, general, "MemIfNumberOfDevices")
        .filter(|count| *count == 1)
        .ok_or_else(|| invalid_lower(graph, general, "MEMIF_CONFIGURATION"))?;
    Ok(MemIfContract {
        dev_error_detect,
        number_of_devices,
    })
}

struct ParsedFls {
    contract: FlsContract,
    explicit_size: bool,
    module_index: Option<usize>,
}

fn inspect_fls(graph: &Graph, module: Option<usize>) -> Result<ParsedFls, Vec<PlanDiagnostic>> {
    let Some(module) = module else {
        return Ok(ParsedFls {
            contract: FlsContract {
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
                total_size: 0,
                sector_size: DEFAULT_FLS_SECTOR,
                page_size: DEFAULT_FLS_PAGE,
                default_mode: "MEMIF_MODE_SLOW",
                max_read_normal: DEFAULT_FLS_SECTOR,
                max_read_fast: DEFAULT_FLS_SECTOR,
                max_write_normal: DEFAULT_FLS_PAGE,
                max_write_fast: DEFAULT_FLS_PAGE,
            },
            explicit_size: false,
            module_index: None,
        });
    };
    let generals = direct_containers(graph, module, "CONTAINERS", "FlsGeneral");
    let cfg_sets = direct_containers(graph, module, "CONTAINERS", "FlsConfigSet");
    let pub_infos = direct_containers(graph, module, "CONTAINERS", "FlsPublishedInformation");
    if generals.len() != 1 || cfg_sets.len() != 1 || pub_infos.len() > 1 {
        return Err(invalid_lower(graph, module, "FLS_CONFIGURATION"));
    }
    let general = generals[0];
    let cfg_set = cfg_sets[0];

    // Rejects: ECUC_Fls_00293 => SWS_Fls_00363
    // Rejects: ECUC_Fls_00292 => SWS_Fls_00110
    // Rejects: ECUC_Fls_00284 => SWS_Fls_00211, SWS_Fls_00212
    // Rejects: ECUC_Fls_00322 => SWS_Fls_00359, SWS_Fls_00360
    if parse_bool(graph, general, "FlsVersionInfoApi") == Some(true)
        || parse_bool(graph, general, "FlsUseInterrupts") == Some(true)
        || parse_bool(graph, general, "FlsAcLoadOnJobStart") == Some(true)
        || parse_bool(graph, general, "FlsTimeoutSupervisionEnabled") == Some(true)
    {
        return Err(invalid_lower(graph, general, "FLS_CONFIGURATION"));
    }
    // Rejects: ECUC_Fls_00316 => ECUC_Fls_00316
    if !direct_containers(graph, cfg_set, "SUB-CONTAINERS", "FlsExternalDriver").is_empty() {
        return Err(invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"));
    }
    if parse_u32(graph, cfg_set, "FlsAcErase").is_some_and(|v| v != 0)
        || parse_u32(graph, cfg_set, "FlsAcWrite").is_some_and(|v| v != 0)
        || parse_u32(graph, cfg_set, "FlsProtection").is_some_and(|v| v != 0)
    {
        return Err(invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"));
    }
    let dev_error_detect = parse_bool(graph, general, "FlsDevErrorDetect").unwrap_or(false);
    let cancel_api = parse_bool(graph, general, "FlsCancelApi").unwrap_or(true);
    let compare_api = parse_bool(graph, general, "FlsCompareApi").unwrap_or(true);
    let blank_check_api = parse_bool(graph, general, "FlsBlankCheckApi").unwrap_or(false);
    let get_status_api = parse_bool(graph, general, "FlsGetStatusApi").unwrap_or(true);
    let get_job_result_api = parse_bool(graph, general, "FlsGetJobResultApi").unwrap_or(true);
    let set_mode_api = parse_bool(graph, general, "FlsSetModeApi").unwrap_or(true);
    let erase_verification =
        parse_bool(graph, general, "FlsEraseVerificationEnabled").unwrap_or(false);
    let write_verification =
        parse_bool(graph, general, "FlsWriteVerificationEnabled").unwrap_or(false);
    if !cancel_api || !get_status_api || !get_job_result_api || !set_mode_api {
        return Err(invalid_lower(graph, general, "FLS_CONFIGURATION"));
    }
    let driver_index = parse_u8(graph, general, "FlsDriverIndex")
        .filter(|id| *id <= 254)
        .unwrap_or(0);
    let base_address = parse_u32(graph, general, "FlsBaseAddress").unwrap_or(0);
    let total_size = parse_u32(graph, general, "FlsTotalSize")
        .filter(|size| *size > 0)
        .ok_or_else(|| invalid_lower(graph, general, "FLS_CONFIGURATION"))?;
    if value(graph, general, "FlsMainFunctionPeriod", false).is_some()
        && parse_positive_float(graph, general, "FlsMainFunctionPeriod", 1e-6).is_none()
    {
        return Err(invalid_lower(graph, general, "FLS_CONFIGURATION"));
    }
    let default_mode = match value(graph, cfg_set, "FlsDefaultMode", false) {
        None | Some("MEMIF_MODE_SLOW") => "MEMIF_MODE_SLOW",
        Some("MEMIF_MODE_FAST") => "MEMIF_MODE_FAST",
        _ => return Err(invalid_lower(graph, cfg_set, "FLS_CONFIGURATION")),
    };
    let sector_lists = direct_containers(graph, cfg_set, "SUB-CONTAINERS", "FlsSectorList");
    if sector_lists.len() != 1 {
        return Err(invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"));
    }
    let sectors = direct_containers(graph, sector_lists[0], "SUB-CONTAINERS", "FlsSector");
    if sectors.is_empty() {
        return Err(invalid_lower(graph, sector_lists[0], "FLS_CONFIGURATION"));
    }
    let mut expected_start: u64 = 0;
    let mut sector_size: Option<u32> = None;
    let mut page_size: Option<u32> = None;
    let mut total_sectors: u64 = 0;
    for sector in sectors {
        let count = parse_u16(graph, sector, "FlsNumberOfSectors")
            .filter(|count| *count > 0)
            .ok_or_else(|| invalid_lower(graph, sector, "FLS_CONFIGURATION"))?;
        let s_size = parse_u32(graph, sector, "FlsSectorSize")
            .filter(|size| *size > 0)
            .ok_or_else(|| invalid_lower(graph, sector, "FLS_CONFIGURATION"))?;
        let p_size = parse_u32(graph, sector, "FlsPageSize")
            .filter(|size| *size > 0)
            .ok_or_else(|| invalid_lower(graph, sector, "FLS_CONFIGURATION"))?;
        let start = parse_u32(graph, sector, "FlsSectorStartaddress")
            .ok_or_else(|| invalid_lower(graph, sector, "FLS_CONFIGURATION"))?;
        if s_size % p_size != 0 || u64::from(start) != expected_start {
            return Err(invalid_lower(graph, sector, "FLS_CONFIGURATION"));
        }
        if let Some(prev_s) = sector_size
            && prev_s != s_size
        {
            return Err(invalid_lower(graph, sector, "FLS_CONFIGURATION"));
        }
        if let Some(prev_p) = page_size
            && prev_p != p_size
        {
            return Err(invalid_lower(graph, sector, "FLS_CONFIGURATION"));
        }
        sector_size = Some(s_size);
        page_size = Some(p_size);
        total_sectors += u64::from(count);
        expected_start += u64::from(count) * u64::from(s_size);
    }
    let sector_size =
        sector_size.ok_or_else(|| invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"))?;
    let page_size = page_size.ok_or_else(|| invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"))?;
    if expected_start != u64::from(total_size)
        || total_sectors < 2
        || !total_sectors.is_multiple_of(2)
    {
        return Err(invalid_lower(graph, cfg_set, "FLS_CONFIGURATION"));
    }
    let max_read_normal = parse_u32(graph, cfg_set, "FlsMaxReadNormalMode")
        .filter(|v| *v > 0)
        .unwrap_or(sector_size);
    let max_read_fast = parse_u32(graph, cfg_set, "FlsMaxReadFastMode")
        .filter(|v| *v > 0)
        .unwrap_or(sector_size);
    let max_write_normal = parse_u32(graph, cfg_set, "FlsMaxWriteNormalMode")
        .filter(|v| *v > 0)
        .unwrap_or(page_size);
    let max_write_fast = parse_u32(graph, cfg_set, "FlsMaxWriteFastMode")
        .filter(|v| *v > 0)
        .unwrap_or(page_size);
    Ok(ParsedFls {
        contract: FlsContract {
            dev_error_detect,
            cancel_api,
            compare_api,
            blank_check_api,
            get_status_api,
            get_job_result_api,
            set_mode_api,
            erase_verification,
            write_verification,
            driver_index,
            base_address,
            total_size,
            sector_size,
            page_size,
            default_mode,
            max_read_normal,
            max_read_fast,
            max_write_normal,
            max_write_fast,
        },
        explicit_size: true,
        module_index: Some(module),
    })
}

struct ParsedMemAcc {
    contract: MemAccContract,
    area_by_path: BTreeMap<String, u16>,
    explicit: bool,
}

fn inspect_memacc(
    graph: &Graph,
    module: Option<usize>,
    fls: &ParsedFls,
) -> Result<ParsedMemAcc, Vec<PlanDiagnostic>> {
    let Some(module) = module else {
        return Ok(ParsedMemAcc {
            contract: MemAccContract {
                dev_error_detect: true,
                compare_api: fls.contract.compare_api,
                areas: vec![MemAccAreaContract {
                    area_id: 0,
                    priority: 0,
                    buffer_alignment: u8::try_from(fls.contract.page_size.min(255)).unwrap_or(32),
                    notify_fee: false,
                    sub_areas: vec![MemAccSubAreaContract {
                        logical_start: 0,
                        physical_start: fls.contract.base_address,
                        number_of_sectors: 0,
                        sector_size: fls.contract.sector_size,
                        page_size: fls.contract.page_size,
                        erase_retries: 0,
                        write_retries: 0,
                    }],
                }],
            },
            area_by_path: BTreeMap::new(),
            explicit: false,
        });
    };
    // Rejects: ECUC_MemAcc_00029 => ECUC_MemAcc_00029
    if !direct_containers(
        graph,
        module,
        "CONTAINERS",
        "MemAccSynchronizationGroupConfiguration",
    )
    .is_empty()
    {
        return Err(invalid_lower(graph, module, "MEMACC_CONFIGURATION"));
    }
    let generals = direct_containers(graph, module, "CONTAINERS", "MemAccGeneral");
    let area_nodes = direct_containers(
        graph,
        module,
        "CONTAINERS",
        "MemAccAddressAreaConfiguration",
    );
    if generals.len() != 1 || area_nodes.is_empty() {
        return Err(invalid_lower(graph, module, "MEMACC_CONFIGURATION"));
    }
    let general = generals[0];
    // Rejects: ECUC_MemAcc_00024 => ECUC_MemAcc_00024
    if parse_bool(graph, general, "MemAcc64BitSupport") == Some(true)
        || value(graph, general, "MemAccPublicCddHeaderFile", false).is_some()
    {
        return Err(invalid_lower(graph, general, "MEMACC_CONFIGURATION"));
    }
    let dev_error_detect = parse_bool(graph, general, "MemAccDevErrorDetect").unwrap_or(false);
    let compare_api = parse_bool(graph, general, "MemAccCompareApi").unwrap_or(false);
    if compare_api && !fls.contract.compare_api {
        return Err(invalid_lower(graph, general, "MEMACC_CONFIGURATION"));
    }
    if value(graph, general, "MemAccMainFunctionPeriod", false).is_some()
        && parse_positive_float(graph, general, "MemAccMainFunctionPeriod", 1e-4).is_none()
    {
        return Err(invalid_lower(graph, general, "MEMACC_CONFIGURATION"));
    }

    let mut seen_ids = BTreeSet::new();
    let mut areas = Vec::new();
    let mut area_by_path = BTreeMap::new();
    for area in area_nodes {
        let area_id = parse_u16(graph, area, "MemAccAddressAreaId").unwrap_or(0);
        if !seen_ids.insert(area_id) {
            return Err(invalid_lower(graph, area, "MEMACC_CONFIGURATION"));
        }
        let priority = parse_u16(graph, area, "MemAccAddressAreaPriority").unwrap_or(0);
        let buffer_alignment = parse_u8(graph, area, "MemAccBufferAlignmentValue").unwrap_or(1);
        let notify_fee = match value(graph, area, "MemAccJobEndNotificationName", false) {
            None | Some("NULL_PTR") => false,
            Some("Fee_MemAccJobEndNotification") => true,
            _ => return Err(invalid_lower(graph, area, "MEMACC_CONFIGURATION")),
        };
        let sub_nodes = direct_containers(
            graph,
            area,
            "SUB-CONTAINERS",
            "MemAccSubAddressAreaConfiguration",
        );
        if sub_nodes.is_empty() {
            return Err(invalid_lower(graph, area, "MEMACC_CONFIGURATION"));
        }
        let mut sub_areas = Vec::new();
        for sub in sub_nodes {
            if parse_bool(graph, sub, "MemAccUseEraseBurst") == Some(true)
                || parse_bool(graph, sub, "MemAccUseWriteBurst") == Some(true)
            {
                return Err(invalid_lower(graph, sub, "MEMACC_CONFIGURATION"));
            }
            if let Some(batch_ref) = value(graph, sub, "MemAccSectorBatchRef", true)
                && !graph.objects.contains_key(batch_ref)
            {
                return Err(invalid_lower(graph, sub, "MEMACC_CONFIGURATION"));
            }
            let logical_start = parse_u32(graph, sub, "MemAccLogicalStartAddress")
                .ok_or_else(|| invalid_lower(graph, sub, "MEMACC_CONFIGURATION"))?;
            let number_of_sectors = parse_u32(graph, sub, "MemAccNumberOfSectors")
                .filter(|count| *count >= 1)
                .ok_or_else(|| invalid_lower(graph, sub, "MEMACC_CONFIGURATION"))?;
            let sector_offset = parse_u32(graph, sub, "MemAccSectorOffset").unwrap_or(0);
            let erase_retries = parse_u8(graph, sub, "MemAccNumberOfEraseRetries").unwrap_or(0);
            let write_retries = parse_u8(graph, sub, "MemAccNumberOfWriteRetries").unwrap_or(0);
            let offset_bytes = u64::from(sector_offset) * u64::from(fls.contract.sector_size);
            let span_bytes = u64::from(number_of_sectors) * u64::from(fls.contract.sector_size);
            let physical_start = u32::try_from(u64::from(fls.contract.base_address) + offset_bytes)
                .map_err(|_| invalid_lower(graph, sub, "MEMACC_CONFIGURATION"))?;
            if u64::from(logical_start) + span_bytes > u64::from(u32::MAX) {
                return Err(invalid_lower(graph, sub, "MEMACC_CONFIGURATION"));
            }
            if fls.explicit_size && offset_bytes + span_bytes > u64::from(fls.contract.total_size) {
                return Err(invalid_lower(graph, sub, "MEMACC_CONFIGURATION"));
            }
            sub_areas.push(MemAccSubAreaContract {
                logical_start,
                physical_start,
                number_of_sectors,
                sector_size: fls.contract.sector_size,
                page_size: fls.contract.page_size,
                erase_retries,
                write_retries,
            });
        }
        sub_areas.sort_by_key(|sub| sub.logical_start);
        for pair in sub_areas.windows(2) {
            let prev_end = u64::from(pair[0].logical_start)
                + u64::from(pair[0].number_of_sectors) * u64::from(pair[0].sector_size);
            if prev_end > u64::from(pair[1].logical_start) {
                return Err(invalid_lower(graph, area, "MEMACC_CONFIGURATION"));
            }
        }
        area_by_path.insert(graph.elements[area].object.clone(), area_id);
        areas.push(MemAccAreaContract {
            area_id,
            priority,
            buffer_alignment,
            notify_fee,
            sub_areas,
        });
    }
    areas.sort_by_key(|area| area.area_id);
    Ok(ParsedMemAcc {
        contract: MemAccContract {
            dev_error_detect,
            compare_api,
            areas,
        },
        area_by_path,
        explicit: true,
    })
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<(Option<PersistenceContract>, Option<StorageLowerContract>), Vec<PlanDiagnostic>> {
    let modules = graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES");
    let find = |name| {
        modules
            .iter()
            .copied()
            .filter(|index| definition_is(graph, *index, name))
            .collect::<Vec<_>>()
    };
    let nvm = find("NvM");
    let fee = find("Fee");
    let memif = find("MemIf");
    let memacc = find("MemAcc");
    let fls = find("Fls");

    let (nvm, fee) = match (nvm.as_slice(), fee.as_slice()) {
        ([], []) => {
            if let Some(&orphan) = memif.first().or(memacc.first()).or(fls.first()) {
                return Err(invalid_lower(graph, orphan, "STORAGE_CONFIGURATION"));
            }
            return Ok((None, None));
        }
        ([nvm], [fee]) => (*nvm, *fee),
        _ => {
            return Err(invalid_nvm(
                graph,
                nvm.first().or(fee.first()).copied().unwrap_or(0),
            ));
        }
    };
    if memif.len() > 1 {
        return Err(invalid_lower(graph, memif[1], "MEMIF_CONFIGURATION"));
    }
    if memacc.len() > 1 {
        return Err(invalid_lower(graph, memacc[1], "MEMACC_CONFIGURATION"));
    }
    if fls.len() > 1 {
        return Err(invalid_lower(graph, fls[1], "FLS_CONFIGURATION"));
    }

    let memif_contract = inspect_memif(graph, memif.first().copied())?;
    let mut parsed_fls = inspect_fls(graph, fls.first().copied())?;
    let mut parsed_memacc = inspect_memacc(graph, memacc.first().copied(), &parsed_fls)?;

    let configs = graph.descendants(nvm, "ECUC-CONTAINER-VALUE");
    let commons: Vec<_> = configs
        .iter()
        .copied()
        .filter(|index| definition_is(graph, *index, "NvMCommon"))
        .collect();
    let [common] = commons.as_slice() else {
        return Err(invalid_nvm(graph, nvm));
    };
    let configuration_id = parse_u16(graph, *common, "NvMCompiledConfigId")
        .ok_or_else(|| invalid_nvm(graph, *common))?;
    // A redundant profile uses the low bit for A/B. Fee excludes 0 and 65535.
    let bits = parse_u16(graph, *common, "NvMDatasetSelectionBits")
        .filter(|bits| *bits <= 1)
        .ok_or_else(|| invalid_nvm(graph, *common))?;
    let max_base = (u16::MAX >> bits) - 1;
    let mut ids = BTreeSet::new();
    let mut bases = BTreeSet::new();
    let mut blocks = Vec::new();
    for index in configs.into_iter().filter(|index| *index != *common) {
        let reject = || invalid_nvm(graph, index);
        let parameter = |key| value(graph, index, key, false);
        let id = parse_u16(graph, index, "NvMNvramBlockIdentifier")
            .filter(|id| *id >= 2 && ids.insert(*id))
            .ok_or_else(reject)?;
        let base = parse_u16(graph, index, "NvMNvBlockBaseNumber")
            .filter(|base| (1..=max_base).contains(base) && bases.insert(*base))
            .ok_or_else(reject)?;
        let copies = match parameter("NvMBlockManagementType") {
            Some("NVM_BLOCK_NATIVE") => 1,
            Some("NVM_BLOCK_REDUNDANT") => 2,
            // Rejects: ECUC_NvM_00062 => SWS_NvM_00559, 00006, 00144, 00444, 00445
            _ => return Err(reject()),
        };
        let crc_bytes = match parameter("NvMBlockCrcType") {
            Some("NVM_CRC8") => 1,
            Some("NVM_CRC16") => 2,
            Some("NVM_CRC32") => 4,
            _ => return Err(reject()),
        };
        let length = parse_u16(graph, index, "NvMNvBlockLength")
            .filter(|length| *length > 0 && length.checked_add(u16::from(crc_bytes)).is_some())
            .ok_or_else(reject)?;
        // Rejects: ECUC_NvM_00035 => ECUC_NvM_00035
        let device_id = parse_u16(graph, index, "NvMNvramDeviceId").ok_or_else(reject)?;
        if !definition_is(graph, index, "NvMBlockDescriptor")
            || parse_u16(graph, index, "NvMNvBlockNum") != Some(copies)
            || device_id >= u16::from(memif_contract.number_of_devices)
            || parse_u16(graph, index, "NvMRomBlockNum") != Some(1)
            || (copies == 2 && bits == 0)
            || !matches!(parameter("NvMBlockUseCrc"), Some("true" | "1"))
        {
            return Err(reject());
        }
        let default = parameter("AutraNvMRomDefaultHex").ok_or_else(reject)?;
        if default.len() != usize::from(length) * 2 {
            return Err(reject());
        }
        let rom = hex::decode(default).map_err(|_| reject())?;
        blocks.push(Block {
            id,
            slot_a: base << bits,
            slot_b: (copies == 2).then_some((base << bits) + 1),
            crc_bytes,
            rom,
        });
    }
    if blocks.is_empty() {
        return Err(invalid_nvm(graph, nvm));
    }
    blocks.sort_by_key(|block| block.id);

    let fee_contract = inspect_fee(graph, fee, &blocks, &parsed_fls, &mut parsed_memacc)?;
    let required_image = 2 * u64::from(fee_contract.bank_size);
    if parsed_fls.explicit_size {
        if u64::from(parsed_fls.contract.total_size) < required_image {
            return Err(invalid_lower(
                graph,
                parsed_fls.module_index.unwrap_or(fee),
                "FLS_CONFIGURATION",
            ));
        }
    } else {
        parsed_fls.contract.total_size = u32::try_from(required_image)
            .map_err(|_| invalid_lower(graph, fee, "FLS_CONFIGURATION"))?;
    }
    if !parsed_memacc.explicit {
        let total_sectors = parsed_fls.contract.total_size / parsed_fls.contract.sector_size;
        parsed_memacc.contract.areas[0].sub_areas[0].number_of_sectors = total_sectors;
        parsed_memacc.contract.areas[0].notify_fee = !fee_contract.polling_mode;
    } else {
        let fee_area = parsed_memacc
            .contract
            .areas
            .iter()
            .find(|area| area.area_id == fee_contract.address_area_id)
            .ok_or_else(|| invalid_lower(graph, fee, "FEE_CONFIGURATION"))?;
        let covered: u64 = fee_area
            .sub_areas
            .iter()
            .map(|sub| u64::from(sub.number_of_sectors) * u64::from(sub.sector_size))
            .sum();
        if covered < required_image {
            return Err(invalid_lower(graph, fee, "MEMACC_CONFIGURATION"));
        }
    }

    Ok((
        Some(PersistenceContract {
            configuration_id,
            blocks,
        }),
        Some(StorageLowerContract {
            memif: memif_contract,
            fee: fee_contract,
            memacc: parsed_memacc.contract,
            fls: parsed_fls.contract,
        }),
    ))
}

fn inspect_fee(
    graph: &Graph,
    fee: usize,
    nvm_blocks: &[Block],
    fls: &ParsedFls,
    memacc: &mut ParsedMemAcc,
) -> Result<FeeContract, Vec<PlanDiagnostic>> {
    let page = fls.contract.page_size;
    let sector = fls.contract.sector_size;
    let all_containers = graph.descendants(fee, "ECUC-CONTAINER-VALUE");
    let (
        dev_error_detect,
        polling_mode,
        virtual_page_size,
        minimum_read_page_size,
        address_area_id,
        fee_blocks,
        block_overhead,
        page_overhead,
    ) = if all_containers.is_empty() {
        let mut slots = Vec::new();
        for block in nvm_blocks {
            let slot_len = u16::try_from(block.rom.len() + usize::from(block.crc_bytes))
                .map_err(|_| invalid_lower(graph, fee, "FEE_CONFIGURATION"))?;
            for number in [Some(block.slot_a), block.slot_b].into_iter().flatten() {
                slots.push(FeeBlockContract {
                    number,
                    length: slot_len,
                    immediate: false,
                    write_cycles: 0,
                });
            }
        }
        (
            true,
            true,
            u16::try_from(page).unwrap_or(32),
            u16::try_from(page).unwrap_or(32),
            memacc.contract.areas[0].area_id,
            slots,
            u16::try_from(2 * page).unwrap_or(64),
            0,
        )
    } else {
        let generals = direct_containers(graph, fee, "CONTAINERS", "FeeGeneral");
        let block_nodes = direct_containers(graph, fee, "CONTAINERS", "FeeBlockConfiguration");
        let pub_infos = direct_containers(graph, fee, "CONTAINERS", "FeePublishedInformation");
        if generals.len() != 1
            || block_nodes.is_empty()
            || pub_infos.len() > 1
            || generals.len() + block_nodes.len() + pub_infos.len() != all_containers.len()
        {
            return Err(invalid_lower(graph, fee, "FEE_CONFIGURATION"));
        }
        let general = generals[0];
        // Rejects: ECUC_Fee_00115 => SWS_Fee_00093
        if parse_bool(graph, general, "FeeVersionInfoApi") == Some(true) {
            return Err(invalid_lower(graph, general, "FEE_CONFIGURATION"));
        }
        let dev_error_detect = parse_bool(graph, general, "FeeDevErrorDetect").unwrap_or(false);
        let polling_mode = parse_bool(graph, general, "FeePollingMode")
            .ok_or_else(|| invalid_lower(graph, general, "FEE_CONFIGURATION"))?;
        let virtual_page_size = parse_u16(graph, general, "FeeVirtualPageSize")
            .filter(|size| *size > 0)
            .ok_or_else(|| invalid_lower(graph, general, "FEE_CONFIGURATION"))?;
        let minimum_read_page_size = parse_u16(graph, general, "FeeMinimumReadPageSize")
            .filter(|size| *size > 0)
            .unwrap_or(virtual_page_size);
        if u32::from(virtual_page_size) < page
            || !u32::from(virtual_page_size).is_multiple_of(page)
            || !sector.is_multiple_of(u32::from(virtual_page_size))
            || !virtual_page_size.is_multiple_of(minimum_read_page_size)
        {
            return Err(invalid_lower(graph, general, "FEE_CONFIGURATION"));
        }
        if value(graph, general, "FeeMainFunctionPeriod", false).is_some()
            && parse_positive_float(graph, general, "FeeMainFunctionPeriod", 1e-6).is_none()
        {
            return Err(invalid_lower(graph, general, "FEE_CONFIGURATION"));
        }
        // Rejects: ECUC_Fee_00112 => SWS_Fee_00052
        // Rejects: ECUC_Fee_00113 => SWS_Fee_00052
        if value(graph, general, "FeeNvmJobEndNotification", false).is_some()
            || value(graph, general, "FeeNvmJobErrorNotification", false).is_some()
        {
            return Err(invalid_lower(graph, general, "FEE_CONFIGURATION"));
        }
        let address_area_id =
            if let Some(area_ref) = value(graph, general, "FeeBufferAlignmentValue", true) {
                *memacc
                    .area_by_path
                    .get(area_ref)
                    .ok_or_else(|| invalid_lower(graph, general, "FEE_CONFIGURATION"))?
            } else if memacc.contract.areas.len() == 1 {
                memacc.contract.areas[0].area_id
            } else {
                return Err(invalid_lower(graph, general, "FEE_CONFIGURATION"));
            };
        let mut seen_numbers = BTreeSet::new();
        let mut fee_blocks = Vec::new();
        for node in block_nodes {
            let number = parse_u16(graph, node, "FeeBlockNumber")
                .filter(|number| (1..=65534).contains(number) && seen_numbers.insert(*number))
                .ok_or_else(|| invalid_lower(graph, node, "FEE_CONFIGURATION"))?;
            let length = parse_u16(graph, node, "FeeBlockSize")
                .filter(|size| *size >= 1)
                .ok_or_else(|| invalid_lower(graph, node, "FEE_CONFIGURATION"))?;
            let immediate = parse_bool(graph, node, "FeeImmediateData")
                .ok_or_else(|| invalid_lower(graph, node, "FEE_CONFIGURATION"))?;
            let write_cycles = parse_u32(graph, node, "FeeNumberOfWriteCycles").unwrap_or(0);
            if let Some(area_ref) = value(graph, node, "FeeMemAccAddressArea", true) {
                let target_area = memacc
                    .area_by_path
                    .get(area_ref)
                    .copied()
                    .ok_or_else(|| invalid_lower(graph, node, "FEE_CONFIGURATION"))?;
                if target_area != address_area_id {
                    return Err(invalid_lower(graph, node, "FEE_CONFIGURATION"));
                }
            }
            fee_blocks.push(FeeBlockContract {
                number,
                length,
                immediate,
                write_cycles,
            });
        }
        for block in nvm_blocks {
            let required_len = u16::try_from(block.rom.len() + usize::from(block.crc_bytes))
                .map_err(|_| invalid_lower(graph, fee, "FEE_CONFIGURATION"))?;
            for slot_number in [Some(block.slot_a), block.slot_b].into_iter().flatten() {
                if !fee_blocks
                    .iter()
                    .any(|fb| fb.number == slot_number && fb.length == required_len)
                {
                    return Err(invalid_lower(graph, fee, "FEE_CONFIGURATION"));
                }
            }
        }
        let block_overhead = pub_infos
            .first()
            .and_then(|info| parse_u16(graph, *info, "FeeBlockOverhead"))
            .unwrap_or(u16::try_from(2 * u32::from(virtual_page_size)).unwrap_or(64));
        let page_overhead = pub_infos
            .first()
            .and_then(|info| parse_u16(graph, *info, "FeePageOverhead"))
            .unwrap_or(0);
        if !polling_mode
            && let Some(area) = memacc
                .contract
                .areas
                .iter_mut()
                .find(|area| area.area_id == address_area_id)
        {
            area.notify_fee = true;
        }
        (
            dev_error_detect,
            polling_mode,
            virtual_page_size,
            minimum_read_page_size,
            address_area_id,
            fee_blocks,
            block_overhead,
            page_overhead,
        )
    };

    let vpage = u64::from(virtual_page_size);
    let bank_header = 2 * vpage;
    let record_overhead = 2 * vpage;
    let mut live_bytes = 0u64;
    let mut max_slot = 1u64;
    for block in &fee_blocks {
        let len = u64::from(block.length);
        max_slot = max_slot.max(len);
        live_bytes += record_overhead + round_up(len, vpage);
    }
    let padded_slot = round_up(max_slot, vpage);
    let workspace = padded_slot.max(bank_header);
    let bank_size = round_up(
        bank_header + 2 * live_bytes + record_overhead + padded_slot,
        u64::from(sector),
    );
    let bank_size =
        u32::try_from(bank_size).map_err(|_| invalid_lower(graph, fee, "FEE_CONFIGURATION"))?;
    let workspace_size =
        u32::try_from(workspace).map_err(|_| invalid_lower(graph, fee, "FEE_CONFIGURATION"))?;

    Ok(FeeContract {
        dev_error_detect,
        polling_mode,
        virtual_page_size,
        minimum_read_page_size,
        address_area_id,
        bank_size,
        workspace_size,
        blocks: fee_blocks,
        block_overhead,
        page_overhead,
    })
}

/// Published settings of inactive features have no effect in this profile.
pub(in crate::integration) fn inactive_parameter(definition: &str, value: &str) -> bool {
    let Some(name) = definition.strip_prefix("/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/") else {
        return false;
    };
    match name {
        "NvMBlockJobPriority" | "NvMMaxNumOfReadRetries" | "NvMMaxNumOfWriteRetries" => {
            value == "0"
        }
        "NvMWriteVerificationDataSize" => value == "1",
        "NvMBlockUseAutoValidation"
        | "NvMBlockUseCompression"
        | "NvMBlockUseCRCCompMechanism"
        | "NvMBlockUsePort"
        | "NvMBlockUseSetRamBlockStatus"
        | "NvMBlockUseSyncMechanism"
        | "NvMBlockWriteProt"
        | "NvMBswMBlockStatusInformation"
        | "NvMResistantToChangedSw"
        | "NvMStaticBlockIDCheck"
        | "NvMWriteBlockOnce"
        | "NvMWriteVerification" => matches!(value, "false" | "0"),
        _ => false,
    }
}
