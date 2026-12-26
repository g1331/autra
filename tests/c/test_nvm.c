/** @file Exercise AUTOSAR R24-11 NvM services, queues, retries, dataset, and online repair. */
#include "Det.h"
#include "Fee.h"
#include "Fls.h"
#include "Fls_HostSector.h"
#include "MemAcc.h"
#include "MemIf.h"
#include "NvM_Cfg.h"
#include "SchM_Fee.h"
#include "SchM_Fls.h"
#include "SchM_MemAcc.h"
#include "SchM_NvM.h"
#include "unity.h"

#define PAGE_BYTES     32u
#define SECTOR_BYTES   256u
#define BANK_BYTES     4096u
#define PAYLOAD_SIZE   9u
#define SMALL_SIZE     4u
#define BLK_NATIVE_ID  2u
#define BLK_REDUND_ID  3u
#define BLK_DATASET_ID 4u
#define BLK_IMM_ID     5u
#define BLK_PRIO_LO_ID 6u
#define BLK_PRIO_HI_ID 7u
#define BLK_WONCE_ID   8u
#define BLK_NOROM_ID   9u

#define SLOT_NATIVE    4u
#define SLOT_REDUND_A  8u
#define SLOT_REDUND_B  9u
#define SLOT_DATASET_0 12u
#define SLOT_DATASET_1 13u
#define SLOT_IMM       16u
#define SLOT_PRIO_LO   20u
#define SLOT_PRIO_HI   24u
#define SLOT_WONCE     28u
#define SLOT_NOROM     32u

#define DEM_EVT_LOR   101u
#define DEM_EVT_INT   102u
#define DEM_EVT_REQ   103u
#define DEM_EVT_WPROT 104u

static const uint8 payload9[PAYLOAD_SIZE]  = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
static const uint8 defaults9[PAYLOAD_SIZE] = {0x63u, 0x28u, 0x77u, 0x11u, 0x22u, 0x33u, 0x44u, 0x55u, 0x66u};
static const uint8 defaults4[SMALL_SIZE]   = {0xAAu, 0xBBu, 0xCCu, 0xDDu};
static const uint8 dataset_rom[SMALL_SIZE] = {0xDEu, 0xADu, 0xBEu, 0xEFu};

static uint8 ram_native[PAYLOAD_SIZE];
static uint8 ram_redund[SMALL_SIZE];
static uint8 ram_dataset[SMALL_SIZE];
static uint8 ram_imm[SMALL_SIZE];
static uint8 ram_prio_lo[SMALL_SIZE];
static uint8 ram_prio_hi[SMALL_SIZE];
static uint8 ram_wonce[SMALL_SIZE];
static uint8 ram_norom[SMALL_SIZE];
static uint8 transfer_buf[PAYLOAD_SIZE + 4u];

static uint8  image[2u * BANK_BYTES];
static uint8  workspace[2u * PAGE_BYTES];
static uint32 index_table[10];

static const Fee_BlockType fee_slots[] = {
    {SLOT_NATIVE, PAYLOAD_SIZE + 1u, FALSE, 10000u},
    {SLOT_REDUND_A, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_REDUND_B, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_DATASET_0, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_DATASET_1, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_IMM, SMALL_SIZE + 1u, TRUE, 10000u},
    {SLOT_PRIO_LO, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_PRIO_HI, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_WONCE, SMALL_SIZE + 1u, FALSE, 10000u},
    {SLOT_NOROM, SMALL_SIZE + 1u, FALSE, 10000u},
};

static const Fee_ConfigType fee_cfg = {
    fee_slots,
    10u,
    0u,
    BANK_BYTES,
    SECTOR_BYTES,
    PAGE_BYTES,
    1u,
    index_table,
    workspace,
    sizeof(workspace),
    0u,
    NULL_PTR,
    NULL_PTR};

static const Fls_StorageType fls_storage = {image, NULL_PTR};
static const Fls_ConfigType  fls_cfg     = {
    sizeof(image),
    SECTOR_BYTES,
    PAGE_BYTES,
    {SECTOR_BYTES, PAGE_BYTES},
    {SECTOR_BYTES, PAGE_BYTES},
    MEMIF_MODE_SLOW,
    NULL_PTR,
    NULL_PTR,
    &fls_storage};

static const MemAcc_SubAddressAreaConfigType memacc_sub[1] = {{
    .logical_start   = 0u,
    .physical_start  = 0u,
    .length          = sizeof(image),
    .sector_size     = SECTOR_BYTES,
    .write_page_size = PAGE_BYTES,
    .read_page_size  = 1u,
    .hw_id           = 0u,
    .mem_instance_id = 0u,
    .erase_retries   = 0u,
    .write_retries   = 0u,
    .use_fls_backend = TRUE,
    .driver          = NULL_PTR,
}};

static const MemAcc_AddressAreaConfigType memacc_areas[1] = {{
    0u,
    0u,
    1u,
    Fee_MemAccJobEndNotification,
    memacc_sub,
    1u,
}};

static const MemAcc_ConfigType memacc_cfg = {memacc_areas, 1u};

/* Optional fault-injection seam wrapped around Fee via MemIf device table. */
static uint8   lock_depth;
static boolean det_expecting;
static uint8   det_last_api;
static uint8   det_last_error;
static uint16  det_count;
static uint16  det_rt_count;
static uint8   det_rt_error;

static uint16 dem_events[16];
static uint8  dem_statuses[16];
static uint16 dem_count;

static uint16                    single_cb_count;
static NvM_BlockRequestType      single_cb_req;
static NvM_RequestResultType     single_cb_res;
static uint16                    multi_cb_count;
static NvM_MultiBlockRequestType multi_cb_req;
static NvM_RequestResultType     multi_cb_res;
static uint16                    init_cb_count;
static boolean                   init_cb_fail;
static uint8                     complete_order[8];
static uint16                    complete_order_count;

static uint16  inject_fail_read_slot;
static uint8   inject_fail_read_times;
static uint16  inject_fail_write_slot;
static uint8   inject_fail_write_times;
static boolean inject_write_fail_active;
static boolean inject_read_fail_active;
static uint16  memif_cancel_count;
static boolean notify_nvm_on_fee_done;

static void
check_unlocked(void)
{
    TEST_ASSERT_EQUAL_UINT8(0u, lock_depth);
}

static Std_ReturnType
wrap_read(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length)
{
    check_unlocked();
    if ((inject_fail_read_slot == BlockNumber) && (inject_fail_read_times > 0u))
    {
        --inject_fail_read_times;
        inject_read_fail_active = TRUE;
        return E_OK;
    }
    inject_read_fail_active = FALSE;
    return Fee_Read(BlockNumber, BlockOffset, DataBufferPtr, Length);
}

static Std_ReturnType
wrap_write(uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    check_unlocked();
    if ((inject_fail_write_slot == BlockNumber) && (inject_fail_write_times > 0u))
    {
        --inject_fail_write_times;
        inject_write_fail_active = TRUE;
        return E_OK;
    }
    inject_write_fail_active = FALSE;
    return Fee_Write(BlockNumber, DataBufferPtr);
}

static void
wrap_cancel(void)
{
    check_unlocked();
    ++memif_cancel_count;
    inject_read_fail_active  = FALSE;
    inject_write_fail_active = FALSE;
    Fee_Cancel();
}

static MemIf_StatusType
wrap_status(void)
{
    check_unlocked();
    return Fee_GetStatus();
}

static MemIf_JobResultType
wrap_job_result(void)
{
    check_unlocked();
    if (inject_read_fail_active)
    {
        inject_read_fail_active = FALSE;
        return MEMIF_JOB_FAILED;
    }
    if (inject_write_fail_active)
    {
        inject_write_fail_active = FALSE;
        return MEMIF_JOB_FAILED;
    }
    return Fee_GetJobResult();
}

static Std_ReturnType
wrap_invalidate(uint16 BlockNumber)
{
    check_unlocked();
    return Fee_InvalidateBlock(BlockNumber);
}

static Std_ReturnType
wrap_erase(uint16 BlockNumber)
{
    check_unlocked();
    return Fee_EraseImmediateBlock(BlockNumber);
}

static const MemIf_DeviceConfigType memif_devices[1] = {{
    0u,
    wrap_read,
    wrap_write,
    wrap_cancel,
    wrap_status,
    wrap_job_result,
    wrap_invalidate,
    wrap_erase,
}};

#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
const MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MemIf_ConfigType MemIf_Config = {memif_devices, 1u, TRUE};
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

static Std_ReturnType
record_dem(uint16 EventId, uint8 EventStatus)
{
    check_unlocked();
    if (dem_count < 16u)
    {
        dem_events[dem_count]   = EventId;
        dem_statuses[dem_count] = EventStatus;
        ++dem_count;
    }
    return E_OK;
}

static Std_ReturnType
record_single_cb(NvM_BlockRequestType req, NvM_RequestResultType res)
{
    check_unlocked();
    ++single_cb_count;
    single_cb_req = req;
    single_cb_res = res;
    return E_OK;
}

static Std_ReturnType
record_order_lo(NvM_BlockRequestType req, NvM_RequestResultType res)
{
    (void)req;
    (void)res;
    check_unlocked();
    if (complete_order_count < 8u)
    {
        complete_order[complete_order_count++] = BLK_PRIO_LO_ID;
    }
    return E_OK;
}

static Std_ReturnType
record_order_hi(NvM_BlockRequestType req, NvM_RequestResultType res)
{
    (void)req;
    (void)res;
    check_unlocked();
    if (complete_order_count < 8u)
    {
        complete_order[complete_order_count++] = BLK_PRIO_HI_ID;
    }
    return E_OK;
}

static Std_ReturnType
record_order_imm(NvM_BlockRequestType req, NvM_RequestResultType res)
{
    (void)req;
    (void)res;
    check_unlocked();
    if (complete_order_count < 8u)
    {
        complete_order[complete_order_count++] = BLK_IMM_ID;
    }
    return E_OK;
}

static void
record_multi_cb(NvM_MultiBlockRequestType req, NvM_RequestResultType res)
{
    check_unlocked();
    ++multi_cb_count;
    multi_cb_req = req;
    multi_cb_res = res;
}

static Std_ReturnType
custom_init_cb(NvM_InitBlockRequestType req)
{
    (void)req;
    check_unlocked();
    ++init_cb_count;
    if (init_cb_fail)
    {
        return E_NOT_OK;
    }
    ram_norom[0] = 0x5Au;
    ram_norom[1] = 0xA5u;
    ram_norom[2] = 0x3Cu;
    ram_norom[3] = 0xC3u;
    return E_OK;
}

const NvM_BlockType NvM_Blocks[NVM_BLOCK_COUNT] = {{
    .id                       = BLK_NATIVE_ID,
    .slot_a                   = SLOT_NATIVE,
    .slot_b                   = 0u,
    .length                   = PAYLOAD_SIZE,
    .crc_bytes                = 1u,
    .device_index             = 0u,
    .management               = NVM_BLOCK_NATIVE,
    .nv_block_num             = 1u,
    .rom_block_num            = 1u,
    .priority                 = 1u,
    .max_read_retries         = 0u,
    .max_write_retries        = 0u,
    .write_prot               = FALSE,
    .write_once               = FALSE,
    .select_read_all          = TRUE,
    .select_write_all         = TRUE,
    .select_first_init_all    = FALSE,
    .use_set_ram_block_status = FALSE,
    .auto_validation          = FALSE,
    .ram                      = ram_native,
    .rom                      = defaults9,
    .single_callback          = NULL_PTR,
    .init_callback            = NULL_PTR,
}};

uint8 *const NvM_TransferBuffer = transfer_buf;

const NvM_ConfigType NvM_Config = {
    .blocks                 = NvM_Blocks,
    .block_count            = NVM_BLOCK_COUNT,
    .transfer_buffer        = transfer_buf,
    .dataset_selection_bits = 2u,
    .polling_mode           = TRUE,
    .job_prioritization     = TRUE,
    .multi_callback         = NULL_PTR,
    .dem                    = {record_dem, DEM_EVT_LOR, DEM_EVT_INT, DEM_EVT_REQ, DEM_EVT_WPROT},
};

static const NvM_BlockType rich_blocks[8] = {
    {BLK_NATIVE_ID,
     SLOT_NATIVE,
     0u,
     PAYLOAD_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     1u,
     5u,
     2u,
     2u,
     FALSE,
     FALSE,
     TRUE,
     TRUE,
     TRUE,
     TRUE,
     TRUE,
     ram_native,
     defaults9,
     record_single_cb,
     NULL_PTR},
    {BLK_REDUND_ID,
     SLOT_REDUND_A,
     SLOT_REDUND_B,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_REDUNDANT,
     2u,
     1u,
     4u,
     2u,
     2u,
     FALSE,
     FALSE,
     TRUE,
     TRUE,
     TRUE,
     FALSE,
     FALSE,
     ram_redund,
     defaults4,
     record_single_cb,
     NULL_PTR},
    {BLK_DATASET_ID,
     SLOT_DATASET_0,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_DATASET,
     2u,
     1u,
     6u,
     0u,
     0u,
     FALSE,
     FALSE,
     TRUE,
     TRUE,
     TRUE,
     FALSE,
     FALSE,
     ram_dataset,
     dataset_rom,
     record_single_cb,
     NULL_PTR},
    {BLK_IMM_ID,
     SLOT_IMM,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     1u,
     0u,
     0u,
     0u,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     ram_imm,
     defaults4,
     record_order_imm,
     NULL_PTR},
    {BLK_PRIO_LO_ID,
     SLOT_PRIO_LO,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     1u,
     10u,
     0u,
     0u,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     ram_prio_lo,
     defaults4,
     record_order_lo,
     NULL_PTR},
    {BLK_PRIO_HI_ID,
     SLOT_PRIO_HI,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     1u,
     2u,
     0u,
     0u,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     ram_prio_hi,
     defaults4,
     record_order_hi,
     NULL_PTR},
    {BLK_WONCE_ID,
     SLOT_WONCE,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     1u,
     7u,
     0u,
     0u,
     FALSE,
     TRUE,
     FALSE,
     TRUE,
     FALSE,
     FALSE,
     FALSE,
     ram_wonce,
     defaults4,
     NULL_PTR,
     NULL_PTR},
    {BLK_NOROM_ID,
     SLOT_NOROM,
     0u,
     SMALL_SIZE,
     1u,
     0u,
     NVM_BLOCK_NATIVE,
     1u,
     0u,
     8u,
     0u,
     0u,
     FALSE,
     FALSE,
     FALSE,
     FALSE,
     TRUE,
     FALSE,
     FALSE,
     ram_norom,
     NULL_PTR,
     NULL_PTR,
     custom_init_cb},
};

static NvM_ConfigType rich_cfg = {
    .blocks                 = rich_blocks,
    .block_count            = 8u,
    .transfer_buffer        = transfer_buf,
    .dataset_selection_bits = 2u,
    .polling_mode           = TRUE,
    .job_prioritization     = TRUE,
    .multi_callback         = record_multi_cb,
    .dem                    = {record_dem, DEM_EVT_LOR, DEM_EVT_INT, DEM_EVT_REQ, DEM_EVT_WPROT},
};

void
SchM_Enter_NvM_NVM_STATE(void)
{
    ++lock_depth;
}
void
SchM_Exit_NvM_NVM_STATE(void)
{
    TEST_ASSERT_GREATER_THAN_UINT8(0u, lock_depth);
    --lock_depth;
}
void
SchM_Enter_Fee_FEE_STATE(void)
{
}
void
SchM_Exit_Fee_FEE_STATE(void)
{
}
void
SchM_Enter_MemAcc_MEMACC_STATE(void)
{
}
void
SchM_Exit_MemAcc_MEMACC_STATE(void)
{
}
void
SchM_Enter_Fls_FLS_STATE(void)
{
}
void
SchM_Exit_Fls_FLS_STATE(void)
{
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    check_unlocked();
    if (!det_expecting)
    {
        TEST_FAIL_MESSAGE("Unexpected DET development error");
    }
    TEST_ASSERT_EQUAL_UINT16(NVM_MODULE_ID, ModuleId);
    det_last_api   = ApiId;
    det_last_error = ErrorId;
    ++det_count;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    (void)ApiId;
    check_unlocked();
    if (!det_expecting)
    {
        TEST_FAIL_MESSAGE("Unexpected DET runtime error");
    }
    TEST_ASSERT_EQUAL_UINT16(NVM_MODULE_ID, ModuleId);
    det_rt_error = ErrorId;
    ++det_rt_count;
    return E_OK;
}

static void
settle_fee(void)
{
    for (unsigned step = 0u; (step < 512u) && (Fee_GetStatus() != MEMIF_IDLE); ++step)
    {
        Fee_MainFunction();
        MemAcc_MainFunction();
        Fls_MainFunction();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
}

static void
pump_nvm(unsigned steps)
{
    for (unsigned step = 0u; step < steps; ++step)
    {
        NvM_MainFunction();
        const MemIf_StatusType after_submit = Fee_GetStatus();
        Fee_MainFunction();
        MemAcc_MainFunction();
        Fls_MainFunction();
        if (notify_nvm_on_fee_done && (after_submit != MEMIF_IDLE) && (Fee_GetStatus() == MEMIF_IDLE))
        {
            if (Fee_GetJobResult() == MEMIF_JOB_OK)
            {
                NvM_JobEndNotification();
            }
            else
            {
                NvM_JobErrorNotification();
            }
        }
    }
}

static NvM_RequestResultType
status_of(NvM_BlockIdType id)
{
    NvM_RequestResultType result = 0xFFu;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetErrorStatus(id, &result));
    return result;
}

static boolean
dem_saw(uint16 event_id, uint8 status)
{
    for (uint16 i = 0u; i < dem_count; ++i)
    {
        if ((dem_events[i] == event_id) && (dem_statuses[i] == status))
        {
            return TRUE;
        }
    }
    return FALSE;
}

static void
reset_counters(void)
{
    lock_depth                  = 0u;
    det_expecting               = FALSE;
    det_last_api                = 0u;
    det_last_error              = 0u;
    det_count                   = 0u;
    det_rt_count                = 0u;
    det_rt_error                = 0u;
    dem_count                   = 0u;
    single_cb_count             = 0u;
    multi_cb_count              = 0u;
    init_cb_count               = 0u;
    init_cb_fail                = FALSE;
    complete_order_count        = 0u;
    inject_fail_read_slot       = 0u;
    inject_fail_read_times      = 0u;
    inject_fail_write_slot      = 0u;
    inject_fail_write_times     = 0u;
    inject_write_fail_active    = FALSE;
    inject_read_fail_active     = FALSE;
    memif_cancel_count          = 0u;
    notify_nvm_on_fee_done      = FALSE;
    rich_cfg.polling_mode       = TRUE;
    rich_cfg.job_prioritization = TRUE;
}

void
setUp(void)
{
    reset_counters();
    for (uint32 i = 0u; i < (uint32)sizeof(image); ++i)
    {
        image[i] = 0xFFu;
    }
    Fls_Init(&fls_cfg);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    MemAcc_Init(&memacc_cfg);
    Fee_Init(&fee_cfg);
    settle_fee();
    NvM_Init(NULL_PTR);
}

void
tearDown(void)
{
    MemAcc_DeInit();
    Fls_HostInjectPowerLossAfterBytes(0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, SECTOR_BYTES));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
}

static void
test_SWS_NvM_00410_writes_payload_and_crc_before_reporting_success(void)
{
    /* Verifies: SWS_NvM_00015, 00185, 00208, 00210, 00212, 00256, 00270, 00280, 00346 */
    uint8 stored[PAYLOAD_SIZE + 1u] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_NATIVE_ID, payload9));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, status_of(BLK_NATIVE_ID));
    settle_fee();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, status_of(BLK_NATIVE_ID));
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Read(0u, SLOT_NATIVE, 0u, stored, sizeof(stored)));
    settle_fee();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload9, stored, PAYLOAD_SIZE);
    TEST_ASSERT_EQUAL_HEX8(0x4Bu, stored[PAYLOAD_SIZE]);
}

static void
test_SWS_NvM_00898_reads_into_permanent_ram_for_null_destination(void)
{
    /* Verifies: SWS_NvM_00010, 00195, 00196, 00278 */
    uint8 stored[PAYLOAD_SIZE + 1u];
    for (unsigned byte = 0u; byte < PAYLOAD_SIZE; ++byte)
    {
        stored[byte]     = payload9[byte];
        ram_native[byte] = 0xA5u;
    }
    stored[PAYLOAD_SIZE] = 0x4Bu;
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, SLOT_NATIVE, stored));
    settle_fee();

    uint8 temporary[PAYLOAD_SIZE] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_NATIVE_ID, temporary));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, status_of(BLK_NATIVE_ID));
    NvM_MainFunction();
    settle_fee();
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload9, temporary, PAYLOAD_SIZE);
    TEST_ASSERT_EACH_EQUAL_UINT8(0xA5u, ram_native, PAYLOAD_SIZE);

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_NATIVE_ID, NULL_PTR));
    NvM_MainFunction();
    settle_fee();
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload9, ram_native, PAYLOAD_SIZE);
}

static void
test_dataset_index_nv_rom_and_error_paths(void)
{
    /* Verifies: SWS_NvM_00006, 00014, 00021, 00137, 00144, 00146, 00192, 00263–00265,
     * SWS_NvM_00374–00377, 00444, 00445, 00448, 00449, 00559, 00602–00607 */
    NvM_Init(&rich_cfg);
    uint8 idx = 0xFFu;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetDataIndex(BLK_DATASET_ID, &idx));
    TEST_ASSERT_EQUAL_UINT8(0u, idx);

    /* Non-dataset blocks: Set returns E_NOT_OK; Get writes 0 and returns E_NOT_OK. */
    idx = 0x55u;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_SetDataIndex(BLK_NATIVE_ID, 0u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_GetDataIndex(BLK_NATIVE_ID, &idx));
    TEST_ASSERT_EQUAL_UINT8(0u, idx);

    /* Write distinct payloads to NV dataset 0 and NV dataset 1. */
    const uint8 d0[SMALL_SIZE] = {0x10u, 0x20u, 0x30u, 0x40u};
    const uint8 d1[SMALL_SIZE] = {0x91u, 0x92u, 0x93u, 0x94u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetDataIndex(BLK_DATASET_ID, 0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_DATASET_ID, d0));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_DATASET_ID));

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetDataIndex(BLK_DATASET_ID, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_DATASET_ID, d1));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_DATASET_ID));

    uint8 out[SMALL_SIZE] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetDataIndex(BLK_DATASET_ID, 0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_DATASET_ID, out));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(d0, out, SMALL_SIZE);

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetDataIndex(BLK_DATASET_ID, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_DATASET_ID, out));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(d1, out, SMALL_SIZE);

    /* ROM dataset index (index == nv_block_num == 2): readable, write rejected as protected. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetDataIndex(BLK_DATASET_ID, 2u));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_DATASET_ID, out));
    pump_nvm(16u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_DATASET_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(dataset_rom, out, SMALL_SIZE);

    det_expecting = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_WriteBlock(BLK_DATASET_ID, d0));
    TEST_ASSERT_EQUAL_UINT8(0x1Bu, det_last_error);
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_WPROT, NVM_DEM_EVENT_FAILED));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_SetDataIndex(BLK_DATASET_ID, 3u));
    TEST_ASSERT_EQUAL_UINT8(0x0Cu, det_last_error);
    det_expecting = FALSE;

    /* Re-init resets dataset index to 0 (SWS_NvM_00192). */
    NvM_Init(&rich_cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetDataIndex(BLK_DATASET_ID, &idx));
    TEST_ASSERT_EQUAL_UINT8(0u, idx);
}

static void
test_priority_queue_immediate_preemption_and_cancel_jobs(void)
{
    /* Verifies: SWS_NvM_00175–00184, 00378–00381, 00385, 00386, 00393–00396, 00535–00537,
     * SWS_NvM_00564–00570, 00725, 00726, 00947, 00948 */
    NvM_Init(&rich_cfg);
    const uint8 v_lo[SMALL_SIZE]  = {1u, 2u, 3u, 4u};
    const uint8 v_hi[SMALL_SIZE]  = {5u, 6u, 7u, 8u};
    const uint8 v_imm[SMALL_SIZE] = {9u, 10u, 11u, 12u};

    /* Start a standard job on BLK_NATIVE_ID so subsequent jobs queue behind it. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_NATIVE_ID, payload9));
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());

    /* Queue low-priority (10), then high-priority (2), then dataset (6) which we cancel. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_PRIO_LO_ID, v_lo));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_PRIO_HI_ID, v_hi));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_DATASET_ID, v_lo));

    /* Cancel queued dataset job before execution; active native job cannot be canceled. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_CancelJobs(BLK_DATASET_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_CANCELED, status_of(BLK_DATASET_ID));
    TEST_ASSERT_EQUAL_UINT16(1u, single_cb_count);
    TEST_ASSERT_EQUAL_UINT8(NVM_REQ_CANCELED, single_cb_res);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_CancelJobs(BLK_NATIVE_ID));

    /* Enqueue immediate write (priority 0): preempts active native job via MemIf_Cancel! */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_IMM_ID, v_imm));
    pump_nvm(256u);

    TEST_ASSERT_GREATER_THAN_UINT16(0u, memif_cancel_count);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_IMM_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_PRIO_HI_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_PRIO_LO_ID));
    /* Order among tracked callbacks: IMM first (preempted), then HI (prio 2), then LO (prio 10). */
    TEST_ASSERT_EQUAL_UINT16(3u, complete_order_count);
    TEST_ASSERT_EQUAL_UINT8(BLK_IMM_ID, complete_order[0]);
    TEST_ASSERT_EQUAL_UINT8(BLK_PRIO_HI_ID, complete_order[1]);
    TEST_ASSERT_EQUAL_UINT8(BLK_PRIO_LO_ID, complete_order[2]);
}

static void
test_write_protection_write_once_erase_invalidate_restore_and_pram(void)
{
    /* Verifies: SWS_NvM_00016, 00054, 00149, 00150, 00316, 00325, 00326, 00341, 00391, 00392,
     * SWS_NvM_00450, 00456, 00457, 00459, 00577, 00578, 00608–00610, 00764, 00793, 00813,
     * SWS_NvM_00954–00965 */
    NvM_Init(&rich_cfg);
    /* Write protection via NvM_SetBlockProtection. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetBlockProtection(BLK_PRIO_LO_ID, TRUE));
    det_expecting = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_WriteBlock(BLK_PRIO_LO_ID, defaults4));
    TEST_ASSERT_EQUAL_UINT8(0x1Bu, det_last_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_InvalidateNvBlock(BLK_PRIO_LO_ID));
    TEST_ASSERT_EQUAL_UINT8(0x1Bu, det_last_error);
    det_expecting = FALSE;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetBlockProtection(BLK_PRIO_LO_ID, FALSE));

    /* WriteBlockOnce: write before first read -> NVM_E_WRITE_ONCE_STATUS_UNKNOWN. */
    det_expecting = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_WriteBlock(BLK_WONCE_ID, defaults4));
    TEST_ASSERT_EQUAL_UINT8(0x1Au, det_last_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_SetBlockProtection(BLK_WONCE_ID, FALSE));
    TEST_ASSERT_EQUAL_UINT8(0x18u, det_last_error);
    det_expecting = FALSE;

    /* PRAM Write/Read + RestorePRAMBlockDefaults (with InitBlockCallback). */
    ram_norom[0] = 0x11u;
    ram_norom[1] = 0x22u;
    ram_norom[2] = 0x33u;
    ram_norom[3] = 0x44u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WritePRAMBlock(BLK_NOROM_ID));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NOROM_ID));
    ram_norom[0] = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadPRAMBlock(BLK_NOROM_ID));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_UINT8(0x11u, ram_norom[0]);

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_RestorePRAMBlockDefaults(BLK_NOROM_ID));
    pump_nvm(16u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NOROM_ID));
    TEST_ASSERT_EQUAL_UINT16(1u, init_cb_count);
    TEST_ASSERT_EQUAL_UINT8(0x5Au, ram_norom[0]);

    /* Erase immediate block succeeds; non-immediate reports NVM_E_BLOCK_CONFIG. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_EraseNvBlock(BLK_IMM_ID));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_IMM_ID));
    det_expecting = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_EraseNvBlock(BLK_PRIO_LO_ID));
    TEST_ASSERT_EQUAL_UINT8(0x18u, det_last_error);
    det_expecting = FALSE;

    /* Invalidate block -> subsequent read returns NVM_REQ_NV_INVALIDATED. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_InvalidateNvBlock(BLK_PRIO_LO_ID));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_PRIO_LO_ID));
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_PRIO_LO_ID, NULL_PTR));
    pump_nvm(64u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_NV_INVALIDATED, status_of(BLK_PRIO_LO_ID));
}

static void
test_read_and_write_retries(void)
{
    /* Verifies: SWS_NvM_00168, 00296, 00526, 00581, 00865, 00873 */
    NvM_Init(&rich_cfg);
    /* Write fails twice (= max_write_retries), succeeds on 3rd attempt! */
    inject_fail_write_slot  = SLOT_NATIVE;
    inject_fail_write_times = 2u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_NATIVE_ID, payload9));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_UINT8(0u, inject_fail_write_times);

    /* Read fails twice (= max_read_retries), succeeds on 3rd attempt! */
    uint8 out[PAYLOAD_SIZE] = {0u};
    inject_fail_read_slot   = SLOT_NATIVE;
    inject_fail_read_times  = 2u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_NATIVE_ID, out));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload9, out, PAYLOAD_SIZE);

    /* Exhaust write retries (3 failures > max_write_retries=2) -> NVM_REQ_NOT_OK + Dem REQ_FAILED.
     */
    dem_count               = 0u;
    inject_fail_write_slot  = SLOT_NATIVE;
    inject_fail_write_times = 3u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_NATIVE_ID, payload9));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_NOT_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_REQ, NVM_DEM_EVENT_FAILED));
}

static void
test_online_redundant_read_repair_and_dem_failure_path(void)
{
    /* Verifies: SWS_NvM_00001, 00199, 00203, 00279, 00284, 00288, 00291, 00294, 00337, 00390,
     * SWS_NvM_00474, 00531, 00546, 00864, 00865, 00868, 00871–00873, 00876 */
    NvM_Init(&rich_cfg);
    const uint8 good[SMALL_SIZE] = {0x41u, 0x42u, 0x43u, 0x44u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLK_REDUND_ID, good));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));

    /* Corrupt Copy A (SLOT_REDUND_A) while Copy B stays valid. */
    uint8 bad_raw[SMALL_SIZE + 1u] = {0xFFu, 0x00u, 0x00u, 0x00u, 0x00u};
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, SLOT_REDUND_A, bad_raw));
    settle_fee();

    /* 1) Single NvM_ReadBlock repairs Copy A online WITHOUT WriteAll! */
    dem_count             = 0u;
    uint8 out[SMALL_SIZE] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_REDUND_ID, out));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(good, out, SMALL_SIZE);
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_LOR, NVM_DEM_EVENT_PASSED));

    /* Confirm Copy A in Fee was actually rewritten with valid data! */
    uint8 check_a[SMALL_SIZE + 1u] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Read(0u, SLOT_REDUND_A, 0u, check_a, sizeof(check_a)));
    settle_fee();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(good, check_a, SMALL_SIZE);

    /* 2) Corrupt Copy A again and force online repair write to fail (all retries exhausted). */
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, SLOT_REDUND_A, bad_raw));
    settle_fee();
    dem_count               = 0u;
    inject_fail_write_slot  = SLOT_REDUND_A;
    inject_fail_write_times = 4u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_REDUND_ID, out));
    pump_nvm(128u);
    /* SWS_NvM_00279: read succeeded from Copy B -> NVM_REQ_OK; SWS_NvM_00546/00868: Dem LOR fail!
     */
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(good, out, SMALL_SIZE);
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_LOR, NVM_DEM_EVENT_FAILED));
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_REQ, NVM_DEM_EVENT_FAILED));

    /* SWS_NvM_00474: WriteAll repairs lost redundancy even when write protection is enabled! */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetBlockProtection(BLK_REDUND_ID, TRUE));
    inject_fail_write_times = 0u;
    dem_count               = 0u;
    for (uint16 i = 0u; i < SMALL_SIZE; ++i)
    {
        ram_redund[i] = good[i];
    }
    det_expecting = TRUE;
    NvM_WriteAll();
    pump_nvm(256u);
    det_expecting = FALSE;
    TEST_ASSERT_EQUAL_UINT8(0x1Au, det_last_error); /* BLK_WONCE_ID write-once status unknown. */
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_LOR, NVM_DEM_EVENT_PASSED));
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Read(0u, SLOT_REDUND_A, 0u, check_a, sizeof(check_a)));
    settle_fee();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(good, check_a, SMALL_SIZE);

    /* 3) Corrupt BOTH copies -> Dem INTEGRITY_FAILED + ROM default recovery. */
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, SLOT_REDUND_A, bad_raw));
    settle_fee();
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, SLOT_REDUND_B, bad_raw));
    settle_fee();
    dem_count = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLK_REDUND_ID, out));
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_RESTORED_DEFAULTS, status_of(BLK_REDUND_ID));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(defaults4, out, SMALL_SIZE);
    TEST_ASSERT_TRUE(dem_saw(DEM_EVT_INT, NVM_DEM_EVENT_FAILED));
}

static void
test_multiblock_selection_cancel_validate_firstinit_and_notifications(void)
{
    /* Verifies: SWS_NvM_00018, 00118, 00235, 00237, 00238, 00243–00254, 00344, 00345,
     * SWS_NvM_00453, 00458, 00460–00463, 00468, 00549, 00855–00862, 00916–00928, 91001 */
    rich_cfg.polling_mode  = FALSE;
    notify_nvm_on_fee_done = TRUE;
    NvM_Init(&rich_cfg);

    /* ReadAll in notification mode: skips DATASET and !select_read_all blocks. */
    det_expecting = FALSE;
    NvM_ReadAll();
    pump_nvm(512u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_BLOCK_SKIPPED, status_of(BLK_DATASET_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_BLOCK_SKIPPED, status_of(BLK_IMM_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_RESTORED_DEFAULTS, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_UINT16(1u, multi_cb_count);
    TEST_ASSERT_EQUAL_UINT8(NVM_READ_ALL, multi_cb_req);

    /* ValidateAll marks auto_validation blocks valid/changed; skips others. */
    NvM_ValidateAll();
    pump_nvm(16u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(0u));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_BLOCK_SKIPPED, status_of(BLK_REDUND_ID));

    /* SetRamBlockStatus(FALSE) causes WriteAll to skip BLK_NATIVE_ID. */
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_SetRamBlockStatus(BLK_NATIVE_ID, FALSE));
    det_expecting = TRUE;
    NvM_WriteAll();
    pump_nvm(512u);
    det_expecting = FALSE;
    TEST_ASSERT_EQUAL_INT(NVM_REQ_BLOCK_SKIPPED, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));

    /* CancelWriteAll before execution cancels immediately with NVM_REQ_CANCELED. */
    NvM_WriteAll();
    NvM_CancelWriteAll();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_CANCELED, status_of(0u));
    TEST_ASSERT_EQUAL_UINT8(NVM_REQ_CANCELED, multi_cb_res);

    /* FirstInitAll writes defaults to selected blocks (including both Redundant & Dataset slots).
     */
    NvM_FirstInitAll();
    pump_nvm(512u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(0u));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NATIVE_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_REDUND_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_DATASET_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NOROM_ID));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_BLOCK_SKIPPED, status_of(BLK_IMM_ID));
}

static void
test_callback_without_ram(void)
{
    NvM_BlockType  block           = rich_cfg.blocks[7];
    NvM_ConfigType config          = rich_cfg;
    uint8          dst[SMALL_SIZE] = {0xA5u, 0xA5u, 0xA5u, 0xA5u};
    block.ram                      = NULL_PTR;
    config.blocks                  = &block;
    config.block_count             = 1u;
    NvM_Init(&config);
    det_expecting = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, NvM_RestoreBlockDefaults(BLK_NOROM_ID, dst));
    TEST_ASSERT_EQUAL_UINT8(0x11u, det_last_error);
    TEST_ASSERT_EQUAL_UINT8(0xA5u, dst[0]);
    det_expecting = FALSE;
    NvM_FirstInitAll();
    pump_nvm(128u);
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, status_of(BLK_NOROM_ID));
    TEST_ASSERT_EQUAL_UINT(0u, init_cb_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(SLOT_NOROM, 0u, dst, SMALL_SIZE));
    settle_fee();
    TEST_ASSERT_EQUAL_INT(MEMIF_BLOCK_INVALID, Fee_GetJobResult());
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_SWS_NvM_00410_writes_payload_and_crc_before_reporting_success);
    RUN_TEST(test_SWS_NvM_00898_reads_into_permanent_ram_for_null_destination);
    RUN_TEST(test_dataset_index_nv_rom_and_error_paths);
    RUN_TEST(test_priority_queue_immediate_preemption_and_cancel_jobs);
    RUN_TEST(test_write_protection_write_once_erase_invalidate_restore_and_pram);
    RUN_TEST(test_read_and_write_retries);
    RUN_TEST(test_online_redundant_read_repair_and_dem_failure_path);
    RUN_TEST(test_multiblock_selection_cancel_validate_firstinit_and_notifications);
    RUN_TEST(test_callback_without_ram);
    return UNITY_END();
}
