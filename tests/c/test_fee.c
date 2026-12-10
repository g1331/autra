/** @file Exercise Fee across real Fls jobs and simulated byte-granular power loss. */
#include "Det.h"
#include "Fee.h"
#include "Fls.h"
#include "Fls_HostSector.h"
#include "SchM_Fee.h"
#include "SchM_Fls.h"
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

static const char path[] = "fee-unity-flash.bin";
static const uint8 live_b[] = {0x23u, 0xffu, 0x89u, 0x11u, 0x43u, 0x80u, 0x34u};
static uint8 image[IMAGE_BYTES];
static uint8 buffer[2u * PAGE_BYTES];
static uint32 index[2];
static uint8 previous[43];
static uint8 incoming[43];
static uint8 replacement[43];
static boolean fee_held;
static boolean fls_held;
static const Fee_BlockType blocks[] = {{BLOCK_A, sizeof(previous)}, {BLOCK_B, sizeof(live_b)}};
static const Fee_ConfigType fee =
    {blocks, 2u, 0u, BANK_BYTES, SECTOR_BYTES, PAGE_BYTES, 0x42u, index, buffer, sizeof(buffer)};
static const Fls_StorageType storage = {image, path};
static const Fls_ConfigType fls = {
    IMAGE_BYTES,
    SECTOR_BYTES,
    PAGE_BYTES,
    {SECTOR_BYTES, PAGE_BYTES},
    {SECTOR_BYTES, PAGE_BYTES},
    MEMIF_MODE_SLOW,
    NULL_PTR,
    NULL_PTR,
    &storage};

void SchM_Enter_Fee_FEE_STATE(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(fls_held);
    fee_held = TRUE;
}

void SchM_Exit_Fee_FEE_STATE(void)
{
    TEST_ASSERT_TRUE(fee_held);
    fee_held = FALSE;
}

void SchM_Enter_Fls_FLS_STATE(void)
{
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(fls_held);
    fls_held = TRUE;
}

void SchM_Exit_Fls_FLS_STATE(void)
{
    TEST_ASSERT_TRUE(fls_held);
    fls_held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(fls_held);
    TEST_FAIL_MESSAGE("Unexpected DET development error");
    return E_NOT_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_ASSERT_FALSE(fee_held);
    TEST_ASSERT_FALSE(fls_held);
    TEST_FAIL_MESSAGE("Unexpected DET runtime error");
    return E_NOT_OK;
}

static void tick(void)
{
    Fee_MainFunction();
    Fls_MainFunction();
}

static void settle(void)
{
    for (uint32 step = 0u; (step < 512u) && (Fee_GetJobResult() == MEMIF_JOB_PENDING); ++step) {
        tick();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fee_GetStatus());
    TEST_ASSERT_NOT_EQUAL(MEMIF_JOB_PENDING, Fee_GetJobResult());
}

static void stop_fls(void)
{
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    Fls_HostInjectPowerLossAfterBytes(0u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, SECTOR_BYTES));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
}

void setUp(void)
{
    (void)remove(path);
    (void)memset(previous, 0x96, sizeof(previous));
    (void)memset(incoming, 0x69, sizeof(incoming));
    (void)memset(replacement, 0x10, sizeof(replacement));
}

void tearDown(void)
{
    if (Fls_GetStatus() == MEMIF_IDLE) {
        stop_fls();
    }
    (void)remove(path);
}

static void initialize(void)
{
    Fls_Init(&fls);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    Fee_Init(&fee);
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY_INTERNAL, Fee_GetStatus());
}

static void expect_data(uint16 number, const uint8 *expected, uint16 offset, uint16 length)
{
    uint8 actual[sizeof(previous)];
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Read(number, offset, actual, length));
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fee_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    if (expected == NULL_PTR) {
        TEST_ASSERT_EQUAL_INT(MEMIF_BLOCK_INVALID, Fee_GetJobResult());
    } else {
        TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
        TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, actual, length);
    }
}

static void write_data(uint16 number, const uint8 *data)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(number, data));
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
}

static void expect_bank(uint8 bank)
{
    uint8 marker[PAGE_BYTES];
    TEST_ASSERT_EQUAL_UINT(
        E_OK,
        Fls_Read((BANK_BYTES * bank) + PAGE_BYTES, marker, sizeof(marker)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EACH_EQUAL_UINT8(0u, marker, PAGE_BYTES);
    const uint32 standby = (bank == 0u) ? BANK_BYTES : 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_BlankCheck(standby, BANK_BYTES));
    Fls_MainFunction();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
}

static void snapshot(uint8 *saved)
{
    FILE *file = fopen(path, "rb");
    TEST_ASSERT_NOT_NULL(file);
    TEST_ASSERT_EQUAL_UINT(IMAGE_BYTES, fread(saved, 1u, IMAGE_BYTES, file));
    TEST_ASSERT_EQUAL_INT(0, fclose(file));
}

static void restore(const uint8 *saved)
{
    FILE *file = fopen(path, "wb");
    TEST_ASSERT_NOT_NULL(file);
    TEST_ASSERT_EQUAL_UINT(IMAGE_BYTES, fwrite(saved, 1u, IMAGE_BYTES, file));
    TEST_ASSERT_EQUAL_INT(0, fclose(file));
    initialize();
    settle();
}

static void cut_write(uint32 cut, boolean invalidate)
{
    Fls_HostInjectPowerLossAfterBytes(cut);
    if (invalidate) {
        TEST_ASSERT_EQUAL_UINT(E_OK, Fee_InvalidateBlock(BLOCK_A));
    } else {
        TEST_ASSERT_EQUAL_UINT(E_OK, Fee_Write(BLOCK_A, incoming));
    }
    for (uint32 step = 0u; (step < 512u) && (Fls_GetStatus() != MEMIF_UNINIT); ++step) {
        tick();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    initialize();
}

static void test_SWS_Fee_00037_blank_slice_overwrite_and_invalidate(void)
{
    /* Verifies: SWS_Fee_00021, 00035, 00075, 00160, 00193 */
    initialize();
    expect_data(BLOCK_A, NULL_PTR, 0u, sizeof(previous));
    write_data(BLOCK_A, previous);
    expect_data(BLOCK_A, &previous[7], 7u, 17u);
    write_data(BLOCK_A, incoming);
    expect_data(BLOCK_A, incoming, 0u, sizeof(incoming));
    TEST_ASSERT_EQUAL_UINT(E_OK, Fee_InvalidateBlock(BLOCK_A));
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fee_GetJobResult());
    settle();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fee_GetJobResult());
    stop_fls();
    initialize();
    expect_data(BLOCK_A, NULL_PTR, 0u, sizeof(previous));
}

static void test_SWS_Fee_00022_read_admission_during_startup_and_idle(void)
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
    expect_data(BLOCK_B, live_b, 0u, sizeof(live_b));
}

static void test_multiple_rotations_preserve_live_blocks(void)
{
    initialize();
    settle();
    write_data(BLOCK_B, live_b);
    write_data(BLOCK_A, previous);
    expect_bank(0u);
    for (uint8 rotation = 1u; rotation <= 5u; ++rotation) {
        write_data(BLOCK_A, incoming);
        write_data(BLOCK_A, replacement);
        expect_bank(rotation % 2u);
        stop_fls();
        initialize();
        expect_data(BLOCK_A, replacement, 0u, sizeof(replacement));
        expect_data(BLOCK_B, live_b, 0u, sizeof(live_b));
    }
}

static void test_equal_write_keeps_flash_unchanged(void)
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

static void check_record_cuts(boolean invalidate)
{
    uint8 saved[IMAGE_BYTES];
    initialize();
    settle();
    write_data(BLOCK_A, previous);
    snapshot(saved);
    stop_fls();
    const uint32 programmed = invalidate ? (2u * PAGE_BYTES) : RECORD_A;
    for (uint32 cut = 0u; cut <= programmed; ++cut) {
        restore(saved);
        cut_write(cut, invalidate);
        const uint8 *expected = previous;
        if (cut == programmed) {
            expected = invalidate ? NULL_PTR : incoming;
        }
        expect_data(BLOCK_A, expected, 0u, sizeof(previous));
        write_data(BLOCK_A, replacement);
        expect_data(BLOCK_A, replacement, 0u, sizeof(replacement));
        stop_fls();
    }
}

static void test_every_append_and_invalidation_cut(void)
{
    check_record_cuts(FALSE);
    (void)remove(path);
    check_record_cuts(TRUE);
}

static void test_every_rotation_cut(void)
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
    for (uint32 cut = 0u; cut <= (activation + BANK_BYTES); ++cut) {
        restore(saved);
        cut_write(cut, FALSE);
        expect_data(BLOCK_A, (cut < activation) ? previous : incoming, 0u, sizeof(previous));
        expect_data(BLOCK_B, live_b, 0u, sizeof(live_b));
        write_data(BLOCK_A, replacement);
        expect_data(BLOCK_A, replacement, 0u, sizeof(replacement));
        expect_data(BLOCK_B, live_b, 0u, sizeof(live_b));
        stop_fls();
    }
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_SWS_Fee_00037_blank_slice_overwrite_and_invalidate);
    RUN_TEST(test_SWS_Fee_00022_read_admission_during_startup_and_idle);
    RUN_TEST(test_multiple_rotations_preserve_live_blocks);
    RUN_TEST(test_equal_write_keeps_flash_unchanged);
    RUN_TEST(test_every_append_and_invalidation_cut);
    RUN_TEST(test_every_rotation_cut);
    return UNITY_END();
}
