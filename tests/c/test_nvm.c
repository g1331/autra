/** @file Exercise public NvM block requests through MemIf, Fee, MemAcc and Fls. */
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

#define BLOCK_ID     2u
#define FEE_SLOT     5u
#define PAYLOAD_SIZE 9u
#define PAGE_BYTES   32u
#define SECTOR_BYTES 256u
#define BANK_BYTES   512u

static const uint8 payload[PAYLOAD_SIZE] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
static const uint8 defaults[PAYLOAD_SIZE] = {0x63u, 0x28u, 0x77u};
static uint8 ram[PAYLOAD_SIZE];
static uint8 transfer[PAYLOAD_SIZE + 1u];
const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY] = {
    {BLOCK_ID, 0u, FEE_SLOT, 0u, PAYLOAD_SIZE, 1u, ram, defaults}};
uint8 *const NvM_TransferBuffer = transfer;

static uint8 image[2u * BANK_BYTES];
static uint8 workspace[2u * PAGE_BYTES];
static uint32 index_table[1];
static const Fee_BlockType slot[] = {{FEE_SLOT, sizeof(transfer), FALSE, 10000u}};
static const Fee_ConfigType fee = {
    slot,
    1u,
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
static const Fls_StorageType storage = {image, NULL_PTR};
static const Fls_ConfigType fls = {
    sizeof(image),
    SECTOR_BYTES,
    PAGE_BYTES,
    {SECTOR_BYTES, PAGE_BYTES},
    {SECTOR_BYTES, PAGE_BYTES},
    MEMIF_MODE_SLOW,
    NULL_PTR,
    NULL_PTR,
    &storage};

static const MemAcc_SubAddressAreaConfigType memacc_sub[1] = {{
    .logical_start = 0u,
    .physical_start = 0u,
    .length = sizeof(image),
    .sector_size = SECTOR_BYTES,
    .write_page_size = PAGE_BYTES,
    .read_page_size = 1u,
    .hw_id = 0u,
    .mem_instance_id = 0u,
    .erase_retries = 0u,
    .write_retries = 0u,
    .use_fls_backend = TRUE,
    .driver = NULL_PTR,
}};

static const MemAcc_AddressAreaConfigType memacc_areas[1] = {{
    0u,
    0u,
    1u,
    Fee_MemAccJobEndNotification,
    memacc_sub,
    1u,
}};

static const MemAcc_ConfigType memacc = {memacc_areas, 1u};

static const MemIf_DeviceConfigType memif_devices[1] = {{
    0u,
    Fee_Read,
    Fee_Write,
    Fee_Cancel,
    Fee_GetStatus,
    Fee_GetJobResult,
    Fee_InvalidateBlock,
    Fee_EraseImmediateBlock,
}};

#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
const MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MemIf_ConfigType
    MemIf_Config = {memif_devices, 1u, TRUE};
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

void SchM_Enter_NvM_NVM_STATE(void) {}
void SchM_Exit_NvM_NVM_STATE(void) {}
void SchM_Enter_Fee_FEE_STATE(void) {}
void SchM_Exit_Fee_FEE_STATE(void) {}
void SchM_Enter_MemAcc_MEMACC_STATE(void) {}
void SchM_Exit_MemAcc_MEMACC_STATE(void) {}
void SchM_Enter_Fls_FLS_STATE(void) {}
void SchM_Exit_Fls_FLS_STATE(void) {}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_FAIL_MESSAGE("Unexpected DET development error");
    return E_NOT_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_FAIL_MESSAGE("Unexpected DET runtime error");
    return E_NOT_OK;
}

static void settle_fee(void)
{
    for (unsigned step = 0u; (step < 256u) && (Fee_GetStatus() != MEMIF_IDLE); ++step) {
        Fee_MainFunction();
        MemAcc_MainFunction();
        Fls_MainFunction();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
}

static NvM_RequestResultType block_result(void)
{
    NvM_RequestResultType result = 0xFFu;
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_GetErrorStatus(BLOCK_ID, &result));
    return result;
}

void setUp(void)
{
    Fls_Init(&fls);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    MemAcc_Init(&memacc);
    Fee_Init(&fee);
    settle_fee();
    NvM_Init(NULL_PTR);
}

void tearDown(void)
{
    MemAcc_DeInit();
    Fls_HostInjectPowerLossAfterBytes(0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, SECTOR_BYTES));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
}

static void test_SWS_NvM_00410_writes_payload_and_crc_before_reporting_success(void)
{
    /* Verifies: SWS_NvM_00015, 00185, 00208, 00210, 00212, 00256, 00270, 00280, 00346 */
    uint8 stored[sizeof(transfer)] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_WriteBlock(BLOCK_ID, payload));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, block_result());
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, block_result());
    settle_fee();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, block_result());
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, block_result());

    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Read(0u, FEE_SLOT, 0u, stored, sizeof(stored)));
    settle_fee();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, stored, PAYLOAD_SIZE);
    /* Independent CRC-8/SAE-J1850 check value for the ASCII test vector. */
    TEST_ASSERT_EQUAL_HEX8(0x4Bu, stored[PAYLOAD_SIZE]);
}

static void test_SWS_NvM_00898_reads_into_permanent_ram_for_null_destination(void)
{
    /* Verifies: SWS_NvM_00010, 00195, 00196, 00278 */
    uint8 stored[sizeof(transfer)];
    for (unsigned byte = 0u; byte < PAYLOAD_SIZE; ++byte) {
        stored[byte] = payload[byte];
        ram[byte] = 0xA5u;
    }
    stored[PAYLOAD_SIZE] = 0x4Bu;
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(0u, FEE_SLOT, stored));
    settle_fee();

    uint8 temporary[PAYLOAD_SIZE] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLOCK_ID, temporary));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, block_result());
    NvM_MainFunction();
    settle_fee();
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, block_result());
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, temporary, PAYLOAD_SIZE);
    TEST_ASSERT_EACH_EQUAL_UINT8(0xA5u, ram, PAYLOAD_SIZE);

    TEST_ASSERT_EQUAL_UINT(E_OK, NvM_ReadBlock(BLOCK_ID, NULL_PTR));
    TEST_ASSERT_EQUAL_INT(NVM_REQ_PENDING, block_result());
    NvM_MainFunction();
    settle_fee();
    NvM_MainFunction();
    TEST_ASSERT_EQUAL_INT(NVM_REQ_OK, block_result());
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, ram, PAYLOAD_SIZE);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_SWS_NvM_00410_writes_payload_and_crc_before_reporting_success);
    RUN_TEST(test_SWS_NvM_00898_reads_into_permanent_ram_for_null_destination);
    return UNITY_END();
}
