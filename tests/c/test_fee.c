/** @file Exercise Fee over MemAcc and Fls across power loss, cancel, immediate erase & callbacks.
 */
#include "Det.h"
#include "Fee.h"
#include "Fee_Cfg.h"
#include "Fls.h"
#include "Fls_HostSector.h"
#include "MemAcc.h"
#include "SchM_Fee.h"
#include "SchM_Fls.h"
#include "SchM_MemAcc.h"
#include "unity.h"

#include <stdio.h>
#include <string.h>

#define PAGE_BYTES   32u
#define SECTOR_BYTES 256u
#define BANK_BYTES   512u
#define IMAGE_BYTES  (2u * BANK_BYTES)
#define BANK_HEADER  (2u * PAGE_BYTES)
#define RECORD_A     (4u * PAGE_BYTES)
#define RECORD_B     (3u * PAGE_BYTES)
#define BLOCK_A      5u
#define BLOCK_B      23u

static const char  path[]   = "fee-unity-flash.bin";
static const uint8 live_b[] = {0x23u, 0xFFu, 0x89u, 0x11u, 0x43u, 0x80u, 0x34u};
static uint8       image[IMAGE_BYTES];
static uint8       buffer[2u * PAGE_BYTES];
static uint32      index_table[2];
static uint8       previous[43];
static uint8       incoming[43];
static uint8       replacement[43];
static boolean     fee_held;
static boolean     memacc_held;
static boolean     fls_held;
static boolean     allow_det;
static boolean     complete_inline;
static boolean     cancel_in_step;
static struct
{
    unsigned dev_count;
    unsigned rt_count;
    uint16   module_id;
    uint8    api_id;
    uint8    error_id;
    unsigned end_callbacks;
    unsigned err_callbacks;
} obs;

static void
on_nvm_end(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    ++obs.end_callbacks;
}

static void
on_nvm_error(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    ++obs.err_callbacks;
}

static const Fee_BlockType blocks[] = {
    {BLOCK_A, sizeof(previous), TRUE,  10000u},
    {BLOCK_B, sizeof(live_b),   FALSE, 10000u},
};

static const Fee_ConfigType fee = {
    blocks,
    2u,
    0u,
    BANK_BYTES,
    SECTOR_BYTES,
    PAGE_BYTES,
    0x42u,
    index_table,
    buffer,
    sizeof(buffer),
    0u,
    on_nvm_end,
    on_nvm_error};

static const Fls_StorageType storage = {image, path};
static const Fls_ConfigType  fls     = {
    IMAGE_BYTES,
    SECTOR_BYTES,
    PAGE_BYTES,
    {SECTOR_BYTES, PAGE_BYTES},
    {SECTOR_BYTES, PAGE_BYTES},
    MEMIF_MODE_SLOW,
    NULL_PTR,
    NULL_PTR,
    &storage
};

static const MemAcc_SubAddressAreaConfigType memacc_sub[1] = {
    {
     .logical_start   = 0u,
     .physical_start  = 0u,
     .length          = IMAGE_BYTES,
     .sector_size     = SECTOR_BYTES,
     .write_page_size = PAGE_BYTES,
     .read_page_size  = 1u,
     .hw_id           = 0u,
     .mem_instance_id = 0u,
     .erase_retries   = 0u,
     .write_retries   = 0u,
     .use_fls_backend = TRUE,
     .driver          = NULL_PTR,
     }
};

static const MemAcc_AddressAreaConfigType memacc_areas[1] = {
    {
     0u, 0u,
     1u, Fee_MemAccJobEndNotification,
     memacc_sub, 1u,
     }
};

static const MemAcc_ConfigType memacc = {memacc_areas, 1u};

static const MemAcc_AddressAreaConfigType memacc_areas_no_cb[1] = {
    {
     0u, 0u,
     1u, NULL_PTR,
     memacc_sub, 1u,
     }
};

static const MemAcc_ConfigType memacc_no_cb = {memacc_areas_no_cb, 1u};

void
SchM_Enter_Fee_FEE_STATE(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    fee_held = TRUE;
}

void
SchM_Exit_Fee_FEE_STATE(void)
{
    TEST_ASSERT_TRUE(fee_held);
    fee_held = FALSE;
}

void
SchM_Enter_MemAcc_MEMACC_STATE(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    memacc_held = TRUE;
}

void
SchM_Exit_MemAcc_MEMACC_STATE(void)
{
    TEST_ASSERT_TRUE(memacc_held);
    memacc_held = FALSE;
    if (complete_inline)
    {
        /* Run the lower scheduler after admission, before MemAcc_Write returns. */
        complete_inline = FALSE;
        MemAcc_MainFunction();
        Fls_MainFunction();
        MemAcc_MainFunction();
        TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(0u));
    }
}

void
SchM_Enter_Fls_FLS_STATE(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    fls_held = TRUE;
}

void
SchM_Exit_Fls_FLS_STATE(void)
{
    TEST_ASSERT_TRUE(fls_held);
    fls_held = FALSE;
    if (cancel_in_step)
    {
        /* Interrupt Fls after begin_step claims the read and before it settles. */
        cancel_in_step = FALSE;
        Fee_Cancel();
        TEST_ASSERT_EQUAL_INT(MEMIF_JOB_CANCELED, Fee_GetJobResult());
        TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(0u));
        TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(BLOCK_A, 0u, replacement, sizeof(replacement)));
        Fee_MainFunction();
        TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    }
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    ++obs.dev_count;
    obs.module_id = ModuleId;
    obs.api_id    = ApiId;
    obs.error_id  = ErrorId;
    if (!allow_det)
    {
        TEST_FAIL_MESSAGE("Unexpected DET development error");
    }
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)InstanceId;
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(memacc_held);
    TEST_ASSERT_FALSE(fls_held);
    ++obs.rt_count;
    obs.module_id = ModuleId;
    obs.api_id    = ApiId;
    obs.error_id  = ErrorId;
    if (!allow_det)
    {
        TEST_FAIL_MESSAGE("Unexpected DET runtime error");
    }
    return E_OK;
}

static void
tick(void)
{
    Fee_MainFunction();
    MemAcc_MainFunction();
    Fls_MainFunction();
}

static void
settle(void)
{
    for (uint32 step = 0u; (step < 1024u) && (Fee_GetStatus() != MEMIF_IDLE); ++step)
    {
        tick();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_NOT_EQUAL(MEMIF_JOB_PENDING, Fee_GetJobResult());
}

static void
stop_fls(void)
{
    MemAcc_DeInit();
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    Fls_HostInjectPowerLossAfterBytes(0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, SECTOR_BYTES));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
}

void
setUp(void)
{
    (void)remove(path);
    (void)memset(previous, 0x96, sizeof(previous));
    (void)memset(incoming, 0x69, sizeof(incoming));
    (void)memset(replacement, 0x10, sizeof(replacement));
    (void)memset(&obs, 0, sizeof(obs));
    complete_inline = FALSE;
    cancel_in_step  = FALSE;
    allow_det       = FALSE;
}

void
tearDown(void)
{
    if (Fls_GetStatus() != MEMIF_UNINIT)
    {
        Fls_Cancel();
        stop_fls();
    }
    (void)remove(path);
}

static void
initialize(void)
{
    Fls_Init(&fls);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    MemAcc_Init(&memacc);
    Fee_Init(&fee);
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY_INTERNAL, Fee_GetStatus());
}

static void
expect_read_result(
    uint16              number,
    const uint8        *expected,
    uint16              offset,
    uint16              length,
    MemIf_JobResultType expected_result)
{
    uint8 actual[sizeof(previous)];
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(number, offset, actual, length));
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    TEST_ASSERT_EQUAL_INT(expected_result, Fee_GetJobResult());
    if (expected_result == MEMIF_JOB_OK)
    {
        TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, actual, length);
    }
}

static void
write_data(uint16 number, const uint8 *data)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(number, data));
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
}

static void
expect_bank(uint8 bank)
{
    uint8 marker[PAGE_BYTES];
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Read((BANK_BYTES * (uint32)bank) + PAGE_BYTES, marker, sizeof(marker)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EACH_EQUAL_UINT8(0u, marker, PAGE_BYTES);
    const uint32 standby = (bank == 0u) ? BANK_BYTES : 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_BlankCheck(standby, BANK_BYTES));
    Fls_MainFunction();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
}

static void
snapshot(uint8 *saved)
{
    FILE *file = fopen(path, "rb");
    TEST_ASSERT_NOT_NULL(file);
    TEST_ASSERT_EQUAL_UINT(IMAGE_BYTES, fread(saved, 1u, IMAGE_BYTES, file));
    TEST_ASSERT_EQUAL_INT(0, fclose(file));
}

static void
restore(const uint8 *saved)
{
    FILE *file = fopen(path, "wb");
    TEST_ASSERT_NOT_NULL(file);
    TEST_ASSERT_EQUAL_UINT(IMAGE_BYTES, fwrite(saved, 1u, IMAGE_BYTES, file));
    TEST_ASSERT_EQUAL_INT(0, fclose(file));
    initialize();
    settle();
}

static void
cut_write(uint32 cut, boolean invalidate)
{
    Fls_HostInjectPowerLossAfterBytes(cut);
    if (invalidate)
    {
        TEST_ASSERT_EQUAL_UINT(E_OK, Fee_InvalidateBlock(BLOCK_A));
    }
    else
    {
        TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, incoming));
    }
    for (uint32 step = 0u; (step < 1024u) && (Fls_GetStatus() != MEMIF_UNINIT); ++step)
    {
        tick();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    MemAcc_DeInit();
    initialize();
}

static void
test_SWS_Fee_00037_blank_slice_overwrite_and_invalidate(void)
{
    /* Verifies: SWS_Fee_00021, 00023, 00024, 00025, 00026, 00034, 00035, 00036, 00049 */
    /* Verifies: SWS_Fee_00055, 00056, 00057, 00075, 00084, 00085, 00087, 00088, 00090, 00091 */
    /* Verifies: SWS_Fee_00092, 00095, 00097, 00104, 00105, 00153, 00154, 00155, 00159, 00160 */
    /* Verifies: SWS_Fee_00168, 00169, 00187, 00188, 00192, 00193, 00194 */
    initialize();
    /* Unwritten block must report MEMIF_BLOCK_INCONSISTENT (SWS_Fee_00159). */
    expect_read_result(BLOCK_A, NULL_PTR, 0u, sizeof(previous), MEMIF_BLOCK_INCONSISTENT);
    TEST_ASSERT_EQUAL_UINT(1u, obs.err_callbacks);
    write_data(BLOCK_A, previous);
    TEST_ASSERT_EQUAL_UINT(1u, obs.end_callbacks);
    expect_read_result(BLOCK_A, &previous[7], 7u, 17u, MEMIF_JOB_OK);
    write_data(BLOCK_A, incoming);
    expect_read_result(BLOCK_A, incoming, 0u, sizeof(incoming), MEMIF_JOB_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_InvalidateBlock(BLOCK_A));
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
    stop_fls();
    initialize();
    /* Explicitly invalidated block must report MEMIF_BLOCK_INVALID (SWS_Fee_00160). */
    expect_read_result(BLOCK_A, NULL_PTR, 0u, sizeof(previous), MEMIF_BLOCK_INVALID);
}

static void
test_SWS_Fee_00022_read_admission_during_startup_and_idle(void)
{
    /* Verifies: SWS_Fee_00073, 00074, 00128, 00129, 00156 */
    uint8 actual[3] = {0u};
    initialize();
    settle();
    write_data(BLOCK_B, live_b);
    stop_fls();

    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(BLOCK_B, 2u, actual, sizeof(actual)));
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT8_ARRAY(&live_b[2], actual, sizeof(actual));
    expect_read_result(BLOCK_B, live_b, 0u, sizeof(live_b), MEMIF_JOB_OK);
}

static void
test_SWS_Fee_00089_cancel_and_erase_immediate_and_det_paths(void)
{
    /* Verifies: SWS_Fee_00005, 00006, 00007, 00009, 00010, 00016, 00066, 00067, 00068, 00071 */
    /* Verifies: SWS_Fee_00076, 00080, 00081, 00094, 00100, 00102, 00103, 00122, 00123, 00124 */
    /* Verifies: SWS_Fee_00126, 00127, 00133, 00134, 00136, 00138, 00141, 00142, 00144, 00146 */
    /* Verifies: SWS_Fee_00157, 00158, 00162, 00163, 00164, 00166, 00172, 00174, 00184, 00195 */
    /* Verifies: SWS_Fee_00196, 91002 */
    uint8 read_buf[sizeof(previous)];
    allow_det = TRUE;

    initialize();
    settle();

    /* Cancel while idle raises FEE_E_INVALID_CANCEL and preserves job result. */
    Fee_Cancel();
    TEST_ASSERT_EQUAL_UINT(1u, obs.rt_count);
    TEST_ASSERT_EQUAL_HEX8(FEE_E_INVALID_CANCEL, obs.error_id);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());

    /* EraseImmediateBlock rejects non-immediate BLOCK_B with FEE_E_INVALID_BLOCK_NO. */
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fee_EraseImmediateBlock(BLOCK_B));
    TEST_ASSERT_EQUAL_HEX8(FEE_E_INVALID_BLOCK_NO, obs.error_id);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());

    /* EraseImmediateBlock succeeds on immediate BLOCK_A (including triggering rotation). */
    write_data(BLOCK_A, previous);
    write_data(BLOCK_B, live_b);
    write_data(BLOCK_A, incoming);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_EraseImmediateBlock(BLOCK_A));
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fee_GetStatus());
    /* Busy rejections leave status MEMIF_BUSY and report FEE_E_BUSY. */
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fee_Read(BLOCK_A, 0u, read_buf, 4u));
    TEST_ASSERT_EQUAL_HEX8(FEE_E_BUSY, obs.error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fee_Write(BLOCK_A, previous));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fee_EraseImmediateBlock(BLOCK_A));
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());

    /* Cancel an active write and verify MEMIF_JOB_CANCELED + subsequent write recovery. */
    const unsigned prev_err_cb = obs.err_callbacks;
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, replacement));
    tick();
    Fee_Cancel();
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_CANCELED, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(prev_err_cb + 1u, obs.err_callbacks);

    /* Next write succeeds cleanly by rotating away from sealed tail. */
    write_data(BLOCK_A, replacement);
    expect_read_result(BLOCK_A, replacement, 0u, sizeof(replacement), MEMIF_JOB_OK);

    /* Invalid config with reserved block number 0x0000 or 0xFFFF is rejected by Fee_Init. */
    const Fee_BlockType bad_blocks[1] = {
        {0xFFFFu, 4u, FALSE, 100u}
    };
    Fee_ConfigType bad_cfg  = fee;
    bad_cfg.blocks          = bad_blocks;
    bad_cfg.count           = 1u;
    const unsigned prev_dev = obs.dev_count;
    Fee_Init(&bad_cfg);
    TEST_ASSERT_EQUAL_UINT(prev_dev + 1u, obs.dev_count);
    TEST_ASSERT_EQUAL_HEX8(FEE_E_INVALID_BLOCK_LEN, obs.error_id);
}

static void
test_multiple_rotations_preserve_live_blocks(void)
{
    initialize();
    settle();
    write_data(BLOCK_B, live_b);
    write_data(BLOCK_A, previous);
    expect_bank(0u);
    for (uint8 rotation = 1u; rotation <= 5u; ++rotation)
    {
        write_data(BLOCK_A, incoming);
        write_data(BLOCK_A, replacement);
        expect_bank(rotation % 2u);
        stop_fls();
        initialize();
        expect_read_result(BLOCK_A, replacement, 0u, sizeof(replacement), MEMIF_JOB_OK);
        expect_read_result(BLOCK_B, live_b, 0u, sizeof(live_b), MEMIF_JOB_OK);
    }
}

static void
test_equal_write_keeps_flash_unchanged(void)
{
    uint8 before[IMAGE_BYTES];
    uint8 after[IMAGE_BYTES];
    initialize();
    settle();
    write_data(BLOCK_A, previous);
    snapshot(before);
    write_data(BLOCK_A, previous);
    snapshot(after);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(before, after, IMAGE_BYTES);
}

static void
check_record_cuts(boolean invalidate)
{
    uint8 saved[IMAGE_BYTES];
    initialize();
    settle();
    write_data(BLOCK_A, previous);
    snapshot(saved);
    stop_fls();
    const uint32 programmed = invalidate ? (2u * PAGE_BYTES) : RECORD_A;
    for (uint32 cut = 0u; cut <= programmed; ++cut)
    {
        restore(saved);
        cut_write(cut, invalidate);
        if (cut == programmed)
        {
            if (invalidate)
            {
                expect_read_result(BLOCK_A, NULL_PTR, 0u, sizeof(previous), MEMIF_BLOCK_INVALID);
            }
            else
            {
                expect_read_result(BLOCK_A, incoming, 0u, sizeof(previous), MEMIF_JOB_OK);
            }
        }
        else
        {
            expect_read_result(BLOCK_A, previous, 0u, sizeof(previous), MEMIF_JOB_OK);
        }
        write_data(BLOCK_A, replacement);
        expect_read_result(BLOCK_A, replacement, 0u, sizeof(replacement), MEMIF_JOB_OK);
        stop_fls();
    }
}

static void
test_every_append_and_invalidation_cut(void)
{
    check_record_cuts(FALSE);
    (void)remove(path);
    check_record_cuts(TRUE);
}

static void
test_every_rotation_cut(void)
{
    uint8 saved[IMAGE_BYTES];
    initialize();
    settle();
    write_data(BLOCK_B, live_b);
    write_data(BLOCK_A, replacement);
    write_data(BLOCK_A, previous);
    snapshot(saved);
    stop_fls();
    /* Receiving, one live copy, the pending record, activation, then obsolete bank erase. */
    const uint32 activation = BANK_HEADER + RECORD_B + RECORD_A;
    for (uint32 cut = 0u; cut <= (activation + BANK_BYTES); ++cut)
    {
        restore(saved);
        cut_write(cut, FALSE);
        expect_read_result(BLOCK_A, (cut < activation) ? previous : incoming, 0u, sizeof(previous), MEMIF_JOB_OK);
        expect_read_result(BLOCK_B, live_b, 0u, sizeof(live_b), MEMIF_JOB_OK);
        write_data(BLOCK_A, replacement);
        expect_read_result(BLOCK_A, replacement, 0u, sizeof(replacement), MEMIF_JOB_OK);
        expect_read_result(BLOCK_B, live_b, 0u, sizeof(live_b), MEMIF_JOB_OK);
        stop_fls();
    }
}

static void
test_inline_lower_completion(void)
{
    initialize();
    settle();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, previous));
    complete_inline = TRUE;
    Fee_MainFunction();
    TEST_ASSERT_FALSE(complete_inline);
    TEST_ASSERT_EQUAL_UINT(0u, obs.end_callbacks);
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    TEST_ASSERT_EQUAL_UINT(1u, obs.end_callbacks);
    expect_read_result(BLOCK_A, previous, 0u, sizeof(previous), MEMIF_JOB_OK);
}

static void
test_SWS_Fee_00052_job_end_notification_forwards_completion(void)
{
    /* Verifies: SWS_Fee_00052 */
    uint8 actual[sizeof(live_b)] = {0u};
    initialize();
    settle();
    write_data(BLOCK_B, live_b);

    /* Detach the direct MemAcc callback so only Fee_JobEndNotification can signal completion. */
    MemAcc_DeInit();
    MemAcc_Init(&memacc_no_cb);
    const unsigned prev_end = obs.end_callbacks;
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(BLOCK_B, 0u, actual, sizeof(actual)));
    Fee_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(0u));
    MemAcc_MainFunction();
    Fls_MainFunction();
    MemAcc_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_IDLE, MemAcc_GetJobStatus(0u));
    TEST_ASSERT_EQUAL_INT(MEMACC_OK, MemAcc_GetJobResult(0u));
#if (FEE_POLLING_MODE == STD_OFF)
    Fee_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(prev_end, obs.end_callbacks);
#endif
    Fee_JobEndNotification();
    Fee_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(prev_end + 1u, obs.end_callbacks);
    TEST_ASSERT_EQUAL_UINT(0u, obs.err_callbacks);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(live_b, actual, sizeof(live_b));
}

static void
test_unissued_notification(void)
{
    initialize();
    settle();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, previous));
    Fee_JobEndNotification();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(0u, obs.end_callbacks);
    settle();
    TEST_ASSERT_EQUAL_UINT(1u, obs.end_callbacks);
}

static void
test_cancel_queued_during_scan(void)
{
    initialize();
    Fee_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, previous));
    Fee_Cancel();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_CANCELED, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(1u, obs.err_callbacks);
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY_INTERNAL, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMACC_JOB_PENDING, MemAcc_GetJobStatus(0u));
    write_data(BLOCK_A, replacement);
    expect_read_result(BLOCK_A, replacement, 0u, sizeof(replacement), MEMIF_JOB_OK);
}

static void
test_requeue_during_fls_cancel(void)
{
    initialize();
    settle();
    write_data(BLOCK_A, previous);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(BLOCK_A, 0u, incoming, sizeof(incoming)));
    Fee_MainFunction();
    MemAcc_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fls_GetStatus());
    cancel_in_step = TRUE;
    Fls_MainFunction();
    TEST_ASSERT_FALSE(cancel_in_step);
    TEST_ASSERT_EACH_EQUAL_UINT8(0x69u, incoming, sizeof(incoming));
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(1u, obs.err_callbacks);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(previous, replacement, sizeof(previous));
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_inline_lower_completion);
    RUN_TEST(test_SWS_Fee_00052_job_end_notification_forwards_completion);
    RUN_TEST(test_unissued_notification);
    RUN_TEST(test_cancel_queued_during_scan);
    RUN_TEST(test_requeue_during_fls_cancel);
    RUN_TEST(test_SWS_Fee_00037_blank_slice_overwrite_and_invalidate);
    RUN_TEST(test_SWS_Fee_00022_read_admission_during_startup_and_idle);
    RUN_TEST(test_SWS_Fee_00089_cancel_and_erase_immediate_and_det_paths);
    RUN_TEST(test_multiple_rotations_preserve_live_blocks);
    RUN_TEST(test_equal_write_keeps_flash_unchanged);
    RUN_TEST(test_every_append_and_invalidation_cut);
    RUN_TEST(test_every_rotation_cut);
    return UNITY_END();
}
