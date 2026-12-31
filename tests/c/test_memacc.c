/** @file Exercise MemAcc address translation, priority arbitration, retries, locks and Fls binding.
 */
#include "Det.h"
#include "Fls.h"
#include "Fls_HostSector.h"
#include "MemAcc.h"
#include "SchM_Fls.h"
#include "SchM_MemAcc.h"
#include "unity.h"

#include <string.h>

#define FLS_SIZE   64u
#define FLS_SECTOR 16u
#define FLS_PAGE   4u

static uint8                 fls_image[FLS_SIZE];
static const Fls_StorageType fls_storage = {fls_image, NULL_PTR};
static const Fls_ConfigType  fls_cfg     = {
    FLS_SIZE,
    FLS_SECTOR,
    FLS_PAGE,
    {FLS_SECTOR, FLS_PAGE},
    {FLS_SECTOR, FLS_PAGE},
    MEMIF_MODE_SLOW,
    NULL_PTR,
    NULL_PTR,
    &fls_storage
};

static boolean memacc_held;
static boolean fls_held;
static struct
{
    unsigned count;
    uint8    api_id;
    uint8    error_id;
} det_log;

static struct
{
    unsigned                 count;
    MemAcc_AddressAreaIdType last_area;
    MemAcc_JobResultType     last_result;
    unsigned                 lock_granted;
    MemAcc_AddressAreaIdType order[4];
    unsigned                 order_count;
} cb_log;

static struct
{
    unsigned                fail_writes;
    unsigned                write_calls;
    unsigned                hw_calls;
    MemAcc_MemJobResultType next_result;
} mock_drv;

void
SchM_Enter_MemAcc_MEMACC_STATE(void)
{
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    memacc_held = TRUE;
}
void
SchM_Exit_MemAcc_MEMACC_STATE(void)
{
    TEST_ASSERT_TRUE(memacc_held);
    memacc_held = FALSE;
}
void
SchM_Enter_Fls_FLS_STATE(void)
{
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    fls_held = TRUE;
}
void
SchM_Exit_Fls_FLS_STATE(void)
{
    TEST_ASSERT_TRUE(fls_held);
    fls_held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    TEST_ASSERT_EQUAL_UINT(MEMACC_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT(0u, InstanceId);
    ++det_log.count;
    det_log.api_id   = ApiId;
    det_log.error_id = ErrorId;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    return E_OK;
}

static void
on_job_end(MemAcc_AddressAreaIdType area_id, MemAcc_JobResultType result)
{
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    ++cb_log.count;
    cb_log.last_area   = area_id;
    cb_log.last_result = result;
    if (cb_log.order_count < 4u)
    {
        cb_log.order[cb_log.order_count] = area_id;
        ++cb_log.order_count;
    }
}

static void
on_lock_granted(void)
{
    TEST_ASSERT_FALSE(memacc_held);
    ++cb_log.lock_granted;
}

static Std_ReturnType
mock_write(
    MemAcc_MemInstanceIdType  inst,
    MemAcc_MemAddressType     addr,
    const MemAcc_MemDataType *src,
    MemAcc_MemLengthType      len)
{
    (void)inst;
    (void)addr;
    (void)src;
    (void)len;
    ++mock_drv.write_calls;
    if (mock_drv.fail_writes > 0u)
    {
        --mock_drv.fail_writes;
        mock_drv.next_result = MEM_JOB_FAILED;
    }
    else
    {
        mock_drv.next_result = MEM_JOB_OK;
    }
    return E_OK;
}

static Std_ReturnType
mock_hw_svc(
    MemAcc_MemInstanceIdType  inst,
    MemAcc_MemHwServiceIdType svc,
    MemAcc_MemDataType       *data,
    MemAcc_MemLengthType     *len)
{
    (void)inst;
    ++mock_drv.hw_calls;
    if ((svc == 0x42u) && (data != NULL_PTR) && (len != NULL_PTR) && (*len >= 1u))
    {
        data[0]              = 0x5Au;
        *len                 = 1u;
        mock_drv.next_result = MEM_JOB_OK;
        return E_OK;
    }
    return E_NOT_OK;
}

static MemAcc_MemJobResultType
mock_get_res(MemAcc_MemInstanceIdType inst)
{
    (void)inst;
    return mock_drv.next_result;
}

static const MemAcc_MemDriverType mock_driver =
    {NULL_PTR, mock_write, NULL_PTR, NULL_PTR, mock_get_res, NULL_PTR, mock_hw_svc, NULL_PTR};

static const MemAcc_SubAddressAreaConfigType fls_sub_low[1] = {
    {
     .logical_start   = 0x1000u,
     .physical_start  = 0u,
     .length          = 32u,
     .sector_size     = FLS_SECTOR,
     .write_page_size = FLS_PAGE,
     .read_page_size  = 1u,
     .hw_id           = 1u,
     .mem_instance_id = 0u,
     .erase_retries   = 0u,
     .write_retries   = 0u,
     .use_fls_backend = TRUE,
     .driver          = NULL_PTR,
     }
};

static const MemAcc_SubAddressAreaConfigType fls_sub_high[1] = {
    {
     .logical_start   = 0x2000u,
     .physical_start  = 32u,
     .length          = 32u,
     .sector_size     = FLS_SECTOR,
     .write_page_size = FLS_PAGE,
     .read_page_size  = 1u,
     .hw_id           = 1u,
     .mem_instance_id = 0u,
     .erase_retries   = 1u,
     .write_retries   = 1u,
     .use_fls_backend = TRUE,
     .driver          = NULL_PTR,
     }
};

static const MemAcc_SubAddressAreaConfigType mock_sub[1] = {
    {
     .logical_start   = 0x3000u,
     .physical_start  = 0u,
     .length          = 32u,
     .sector_size     = 16u,
     .write_page_size = 4u,
     .read_page_size  = 1u,
     .hw_id           = 2u,
     .mem_instance_id = 0u,
     .erase_retries   = 0u,
     .write_retries   = 2u,
     .use_fls_backend = FALSE,
     .driver          = &mock_driver,
     }
};

static const MemAcc_AddressAreaConfigType areas[3] = {
    {0u, 1u, 1u, on_job_end, fls_sub_low,  1u},
    {1u, 5u, 1u, on_job_end, fls_sub_high, 1u},
    {2u, 3u, 1u, on_job_end, mock_sub,     1u},
};

static const MemAcc_ConfigType memacc_cfg = {areas, 3u};

static void
pump(unsigned ticks)
{
    for (unsigned i = 0u; i < ticks; ++i)
    {
        MemAcc_MainFunction();
        Fls_MainFunction();
    }
}

void
setUp(void)
{
    (void)memset(&det_log, 0, sizeof(det_log));
    (void)memset(&cb_log, 0, sizeof(cb_log));
    (void)memset(&mock_drv, 0, sizeof(mock_drv));
    memacc_held = FALSE;
    fls_held    = FALSE;
    Fls_Init(&fls_cfg);
    MemAcc_Init(&memacc_cfg);
}

void
tearDown(void)
{
    MemAcc_DeInit();
    if (Fls_GetStatus() != MEMIF_UNINIT)
    {
        Fls_Cancel();
        Fls_HostInjectPowerLossAfterBytes(0u);
        (void)Fls_Erase(0u, FLS_SECTOR);
        Fls_MainFunction();
    }
}

/* Verifies: SWS_MemAcc_00015, 00020, 00092, 00104, 00105, 00106, 00118, 00119, 00120
 * Verifies: SWS_MemAcc_10019, 10020, 10021, 10022, 10023, 10024, 10025, 10026, 10027, 10040
 */
static void
test_logical_to_physical_translation_and_memory_info(void)
{
    const uint8           tx[4] = {0x11u, 0x22u, 0x33u, 0x44u};
    uint8                 rx[4] = {0u};
    MemAcc_MemoryInfoType info;
    MemAcc_JobInfoType    job_info;

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_GetMemoryInfo(1u, 0x2004u, &info));
    TEST_ASSERT_EQUAL_UINT(0x2000u, info.LogicalStartAddress);
    TEST_ASSERT_EQUAL_UINT(32u, info.PhysicalStartAddress);
    TEST_ASSERT_EQUAL_UINT(32u, info.MaxOffset);
    TEST_ASSERT_EQUAL_UINT(FLS_SECTOR, info.EraseSectorSize);
    TEST_ASSERT_EQUAL_UINT(FLS_PAGE, info.WritePageSize);
    TEST_ASSERT_EQUAL_UINT(1u, info.HwId);

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(1u, 0x2004u, tx, sizeof(tx)));
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(1u));
    MemAcc_GetJobInfo(1u, &job_info);
    TEST_ASSERT_EQUAL_UINT(0x2004u, job_info.LogicalAddress);
    TEST_ASSERT_EQUAL_UINT(36u, job_info.MemAddress);
    TEST_ASSERT_EQUAL_INT(MEMACC_WRITE_JOB, job_info.CurrentJob);

    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(1u));
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    TEST_ASSERT_EQUAL_UINT(4u, MemAcc_GetProcessedLength(1u));
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.count);
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.last_area);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(tx, &fls_image[36], sizeof(tx));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Read(1u, 0x2004u, rx, sizeof(rx)));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(tx, rx, sizeof(tx));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Compare(1u, 0x2004u, tx, sizeof(tx)));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_BlankCheck(1u, 0x2004u, sizeof(tx)));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_INCONSISTENT, MemAcc_GetJobResult(1u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Erase(1u, 0x2000u, FLS_SECTOR));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_BlankCheck(1u, 0x2000u, FLS_SECTOR));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    TEST_ASSERT_EQUAL_UINT(0u, det_log.count);
}

/* Verifies: SWS_MemAcc_00017, 00018, 00047, 00112, 00113, 00114 */
static void
test_pending_area_rejects_read_and_preserves_compare(void)
{
    uint8 data[4] = {0u};
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(1u));
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    data[0] = (uint8)(fls_image[32] ^ 0xFFu);
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Compare(1u, 0x2000u, data, sizeof(data)));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Read(1u, 0x2000u, data, sizeof(data)));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_BUSY, det_log.error_id);
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(1u));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_INCONSISTENT, MemAcc_GetJobResult(1u));
}

/* Verifies: SWS_MemAcc_00006, 00008, 00014, 00021 */
static void
test_priority_arbitration_and_cancel(void)
{
    const uint8 data_low[4]  = {0xAAu, 0xBBu, 0xCCu, 0xDDu};
    const uint8 data_high[4] = {0x55u, 0x66u, 0x77u, 0x88u};
    /* Queue low-priority area 0 first, then high-priority area 1 before ticking. */
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(0u, 0x1000u, data_low, sizeof(data_low)));
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(1u, 0x2000u, data_high, sizeof(data_high)));
    pump(16u);
    TEST_ASSERT_EQUAL_UINT(2u, cb_log.order_count);
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.order[0]);
    TEST_ASSERT_EQUAL_UINT(0u, cb_log.order[1]);

    /* Cancel a queued job before execution. */
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Erase(0u, 0x1000u, FLS_SECTOR));
    MemAcc_Cancel(0u);
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(0u));
    TEST_ASSERT_EQUAL_INT(MEMACC_CANCELED, MemAcc_GetJobResult(0u));
    TEST_ASSERT_EQUAL_INT(MEMACC_CANCELED, cb_log.last_result);
}

static void
assert_completed_write_info(void)
{
    MemAcc_JobInfoType info;
    MemAcc_GetJobInfo(1u, &info);
    TEST_ASSERT_EQUAL_INT(MEMACC_WRITE_JOB, info.CurrentJob);
    TEST_ASSERT_EQUAL_UINT(0x2004u, info.LogicalAddress);
    TEST_ASSERT_EQUAL_UINT(4u, info.Length);
    TEST_ASSERT_EQUAL_UINT(1u, info.HwId);
    TEST_ASSERT_EQUAL_UINT(0u, info.MemInstanceId);
    TEST_ASSERT_EQUAL_UINT(36u, info.MemAddress);
    TEST_ASSERT_EQUAL_UINT(4u, info.MemLength);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, info.MemResult);
    TEST_ASSERT_EQUAL_UINT(4u, MemAcc_GetProcessedLength(1u));
}

static void
assert_lock_info(void)
{
    MemAcc_JobInfoType info;
    MemAcc_GetJobInfo(1u, &info);
    TEST_ASSERT_EQUAL_INT(MEMACC_REQUESTLOCK_JOB, info.CurrentJob);
    TEST_ASSERT_EQUAL_UINT(0x2010u, info.LogicalAddress);
    TEST_ASSERT_EQUAL_UINT(16u, info.Length);
    TEST_ASSERT_EQUAL_UINT(1u, info.HwId);
    TEST_ASSERT_EQUAL_UINT(0u, info.MemInstanceId);
    TEST_ASSERT_EQUAL_UINT(48u, info.MemAddress);
    TEST_ASSERT_EQUAL_UINT(16u, info.MemLength);
    TEST_ASSERT_EQUAL_UINT(0u, MemAcc_GetProcessedLength(1u));
}

/* Verifies: SWS_MemAcc_10030, 10022, 00120, 00020, 00104 */
static void
test_lock_replaces_write_range_and_progress_through_release(void)
{
    const uint8 tx[4] = {0x11u, 0x22u, 0x33u, 0x44u};
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(1u, 0x2004u, tx, sizeof(tx)));
    pump(8u);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    assert_completed_write_info();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_RequestLock(1u, 0x2010u, 0u, on_lock_granted));
    TEST_ASSERT_EQUAL_UINT(1u, det_log.count);
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_ADDRESS_LENGTH, det_log.error_id);
    assert_completed_write_info();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_RequestLock(1u, 0x2010u, 17u, on_lock_granted));
    TEST_ASSERT_EQUAL_UINT(2u, det_log.count);
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_ADDRESS_LENGTH, det_log.error_id);
    assert_completed_write_info();

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_RequestLock(1u, 0x2010u, 16u, on_lock_granted));
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(1u));
    TEST_ASSERT_EQUAL_UINT(0u, cb_log.lock_granted);
    assert_lock_info();
    MemAcc_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(1u));
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.lock_granted);
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.count);
    assert_lock_info();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_ReleaseLock(1u, 0x2004u, 4u));
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_ReleaseLock(1u, 0x2010u, 16u));
    assert_lock_info();
}

static void
init_two_sub_areas(void)
{
    static MemAcc_SubAddressAreaConfigType subs[2];
    static MemAcc_AddressAreaConfigType    area;
    static const MemAcc_ConfigType         config = {.areas = &area, .area_count = 1u};
    subs[0]                                       = fls_sub_high[0];
    subs[1]                                       = mock_sub[0];
    subs[1].mem_instance_id                       = 7u;
    area                                          = areas[1];
    area.sub_areas                                = subs;
    area.sub_area_count                           = 2u;
    MemAcc_Init(&config);
}

/* Verifies: SWS_MemAcc_00021, 00092, 00105 */
static void
test_canceled_lock_and_retry_in_another_sub_area(void)
{
    MemAcc_JobInfoType info;
    init_two_sub_areas();

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_RequestLock(1u, 0x2010u, 16u, on_lock_granted));
    MemAcc_Cancel(1u);
    MemAcc_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, cb_log.lock_granted);
    TEST_ASSERT_EQUAL_INT(MEMACC_CANCELED, MemAcc_GetJobResult(1u));
    assert_lock_info();
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_RequestLock(1u, 0x3004u, 8u, on_lock_granted));
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(1u));
    MemAcc_GetJobInfo(1u, &info);
    TEST_ASSERT_EQUAL_INT(MEMACC_REQUESTLOCK_JOB, info.CurrentJob);
    TEST_ASSERT_EQUAL_UINT(0x3004u, info.LogicalAddress);
    TEST_ASSERT_EQUAL_UINT(8u, info.Length);
    TEST_ASSERT_EQUAL_UINT(2u, info.HwId);
    TEST_ASSERT_EQUAL_UINT(7u, info.MemInstanceId);
    TEST_ASSERT_EQUAL_UINT(4u, info.MemAddress);
    TEST_ASSERT_EQUAL_UINT(8u, info.MemLength);
    TEST_ASSERT_EQUAL_INT(MEMACC_CANCELED, info.MemResult);
    TEST_ASSERT_EQUAL_UINT(0u, MemAcc_GetProcessedLength(1u));
    TEST_ASSERT_EQUAL_INT(MEMACC_CANCELED, MemAcc_GetJobResult(1u));
    MemAcc_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.lock_granted);
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_ReleaseLock(1u, 0x3004u, 8u));
    MemAcc_Init(&memacc_cfg);
}

static void
test_hw_service_clears_previous_sub_area_addresses(void)
{
    const uint8        tx[4]  = {1u, 2u, 3u, 4u};
    uint8              buf[2] = {0u};
    MemAcc_LengthType  len    = sizeof(buf);
    MemAcc_JobInfoType info;
    init_two_sub_areas();
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(1u, 0x2004u, tx, sizeof(tx)));
    pump(8u);
    assert_completed_write_info();

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_HwSpecificService(1u, 2u, 0x42u, buf, &len));
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(1u));
    MemAcc_GetJobInfo(1u, &info);
    TEST_ASSERT_EQUAL_INT(MEMACC_MEMHWSPECIFIC_JOB, info.CurrentJob);
    TEST_ASSERT_EQUAL_UINT(2u, info.HwId);
    TEST_ASSERT_EQUAL_UINT(7u, info.MemInstanceId);
    TEST_ASSERT_EQUAL_UINT(0u, info.LogicalAddress);
    TEST_ASSERT_EQUAL_UINT(0u, info.MemAddress);
    TEST_ASSERT_EQUAL_UINT(sizeof(buf), info.Length);
    TEST_ASSERT_EQUAL_UINT(sizeof(buf), info.MemLength);
    TEST_ASSERT_EQUAL_UINT(0u, MemAcc_GetProcessedLength(1u));
    pump(6u);
    TEST_ASSERT_EQUAL_UINT(1u, mock_drv.hw_calls);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(1u));
}

/* Verifies: SWS_MemAcc_00100, 10028 */
static void
test_retries_lock_activate_and_hw_specific(void)
{
    const uint8       data[4]   = {1u, 2u, 3u, 4u};
    uint8             hw_buf[4] = {0u};
    MemAcc_LengthType hw_len    = sizeof(hw_buf);

    mock_drv.fail_writes = 2u;
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_Write(2u, 0x3000u, data, sizeof(data)));
    pump(12u);
    TEST_ASSERT_EQUAL_UINT(3u, mock_drv.write_calls);
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(2u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_HwSpecificService(2u, 2u, 0x42u, hw_buf, &hw_len));
    pump(6u);
    TEST_ASSERT_EQUAL_UINT(1u, mock_drv.hw_calls);
    TEST_ASSERT_EQUAL_HEX8(0x5Au, hw_buf[0]);
    TEST_ASSERT_EQUAL_UINT(1u, hw_len);

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_RequestLock(0u, 0x1000u, 16u, on_lock_granted));
    pump(4u);
    TEST_ASSERT_EQUAL_UINT(1u, cb_log.lock_granted);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Erase(0u, 0x1000u, FLS_SECTOR));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_BUSY, det_log.error_id);
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_ReleaseLock(0u, 0x1000u, 16u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_ActivateMem(0u, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, MemAcc_DeactivateMem(0u, 1u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_ActivateMem(0u, 99u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_HW_ID, det_log.error_id);
}

/* Verifies: SWS_MemAcc_00004, 00043, 00044, 00045, 00051, 00055, 00126 */
static void
test_det_checks_on_uninit_and_invalid_arguments(void)
{
    uint8 buf[4] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Read(99u, 0x1000u, buf, 4u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_ADDRESS_AREA_ID, det_log.error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Read(0u, 0x1000u, NULL_PTR, 4u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_POINTER, det_log.error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Write(0u, 0x1001u, buf, 4u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_ADDRESS_LENGTH, det_log.error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Erase(0u, 0x1000u, 4u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_PARAM_ADDRESS_LENGTH, det_log.error_id);

    MemAcc_DeInit();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemAcc_Read(0u, 0x1000u, buf, 4u));
    TEST_ASSERT_EQUAL_HEX8(MEMACC_E_UNINIT, det_log.error_id);
    MemAcc_Init(&memacc_cfg);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_logical_to_physical_translation_and_memory_info);
    RUN_TEST(test_pending_area_rejects_read_and_preserves_compare);
    RUN_TEST(test_priority_arbitration_and_cancel);
    RUN_TEST(test_lock_replaces_write_range_and_progress_through_release);
    RUN_TEST(test_canceled_lock_and_retry_in_another_sub_area);
    RUN_TEST(test_hw_service_clears_previous_sub_area_addresses);
    RUN_TEST(test_retries_lock_activate_and_hw_specific);
    RUN_TEST(test_det_checks_on_uninit_and_invalid_arguments);
    return UNITY_END();
}
