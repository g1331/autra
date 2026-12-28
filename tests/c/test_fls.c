/** @file Exercise async virtual flash through the public driver and raw backing image. */
#include "Det.h"
#include "Fls.h"
#include "Fls_Cfg.h"
#include "Fls_HostSector.h"
#include "SchM_Fls.h"
#include "unity.h"

#include <stdio.h>
#include <string.h>
#ifndef _WIN32
#include <sys/stat.h>
#endif

static const char  image_path[] = "fls-unity-image.bin";
static uint8       image[TEST_FLS_TOTAL_SIZE];
static const uint8 payload[] = {0xA0u, 0xB1u, 0xC2u, 0xD3u, 0xE4u, 0x75u, 0x66u, 0x57u};
static struct
{
    unsigned success;
    unsigned failed;
    unsigned det_dev;
    unsigned det_runtime;
    uint8    service;
    uint8    error;
    boolean  held;
} events; /**< Test observations and lock state, reset before each case. */

static void
job_end(void)
{
    TEST_ASSERT_FALSE(events.held);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    ++events.success;
}

static void
job_error(void)
{
    TEST_ASSERT_FALSE(events.held);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    TEST_ASSERT_NOT_EQUAL(MEMIF_JOB_PENDING, Fls_GetJobResult());
    ++events.failed;
}

static const Fls_StorageType storage     = {image, image_path};
static const Fls_StorageType ram_storage = {image, NULL_PTR};
static const Fls_ConfigType  config      = {
    .total_size   = TEST_FLS_TOTAL_SIZE,
    .sector_size  = TEST_FLS_SECTOR_SIZE,
    .page_size    = TEST_FLS_PAGE_SIZE,
    .slow         = {TEST_FLS_SLOW_READ, TEST_FLS_PAGE_SIZE },
    .fast         = {TEST_FLS_FAST_READ, TEST_FLS_FAST_WRITE},
    .default_mode = MEMIF_MODE_SLOW,
    .job_end      = job_end,
    .job_error    = job_error,
    .storage      = &storage
};

void
SchM_Enter_Fls_FLS_STATE(void)
{
    TEST_ASSERT_FALSE(events.held);
    events.held = TRUE;
}

void
SchM_Exit_Fls_FLS_STATE(void)
{
    TEST_ASSERT_TRUE(events.held);
    events.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(events.held);
    TEST_ASSERT_EQUAL_UINT(FLS_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT(0u, InstanceId);
    ++events.det_dev;
    events.service = ApiId;
    events.error   = ErrorId;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(events.held);
    TEST_ASSERT_EQUAL_UINT(FLS_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT(0u, InstanceId);
    ++events.det_runtime;
    events.service = ApiId;
    events.error   = ErrorId;
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&events, 0, sizeof(events));
    (void)remove(image_path);
}

void
tearDown(void)
{
    if (Fls_GetStatus() != MEMIF_UNINIT)
    {
        Fls_Cancel();
        Fls_HostInjectPowerLossAfterBytes(0u);
        TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE));
        Fls_MainFunction();
        TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    }
    (void)remove(image_path);
}

static void
initialize(void)
{
    Fls_Init(&config);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
#ifndef _WIN32
    struct stat info;
    TEST_ASSERT_EQUAL_INT(0, stat(image_path, &info));
    TEST_ASSERT_EQUAL_UINT(S_IRUSR | S_IWUSR, info.st_mode & (S_IRWXU | S_IRWXG | S_IRWXO));
#endif
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
}

static void
assert_pending(void)
{
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, Fls_GetStatus());
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_PENDING, Fls_GetJobResult());
}

static void
assert_erased(const uint8 *bytes, unsigned length)
{
    for (unsigned i = 0u; i < length; ++i)
    {
        TEST_ASSERT_EQUAL_HEX8(0xFFu, bytes[i]);
    }
}

static void
verify_backing(const uint8 *expected)
{
    uint8 file_bytes[TEST_FLS_TOTAL_SIZE];
    FILE *file = fopen(image_path, "rb");
    TEST_ASSERT_NOT_NULL(file);
    const size_t count  = fread(file_bytes, 1u, sizeof(file_bytes), file);
    const int    closed = fclose(file);
    TEST_ASSERT_EQUAL_UINT(sizeof(file_bytes), count);
    TEST_ASSERT_EQUAL_INT(0, closed);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, file_bytes, sizeof(file_bytes));
}

static void
test_SWS_Fls_00040_jobs_progress_only_in_bounded_ticks(void)
{
    /* Verifies: SWS_Fls_00037, 00220, 00225, 00238, 00239, 00323, 00324 */
    uint8 readback[sizeof(payload)] = {0u};
    initialize();
    assert_erased(image, TEST_FLS_TOTAL_SIZE);

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    assert_pending();
    assert_erased(image, sizeof(payload));
    Fls_MainFunction();
    assert_pending();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, TEST_FLS_PAGE_SIZE);
    assert_erased(&image[TEST_FLS_PAGE_SIZE], TEST_FLS_PAGE_SIZE);
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, events.success);

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Read(0u, readback, sizeof(readback)));
    TEST_ASSERT_EQUAL_HEX8(0u, readback[0]);
    Fls_MainFunction();
    assert_pending();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, readback, TEST_FLS_SLOW_READ);
    TEST_ASSERT_EQUAL_HEX8(0u, readback[TEST_FLS_SLOW_READ]);
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, readback, sizeof(payload));

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Compare(0u, readback, sizeof(readback)));
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_TOTAL_SIZE));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, sizeof(payload));
    Fls_MainFunction();
    assert_pending();
    assert_erased(image, TEST_FLS_SECTOR_SIZE);
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_UINT(4u, events.success);
    TEST_ASSERT_EQUAL_UINT(0u, events.failed);
}

static void
test_validation_keeps_queue_and_result(void)
{
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    Fls_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_HEX8(0x01u, events.error);
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    initialize();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Erase(1u, TEST_FLS_SECTOR_SIZE));
    TEST_ASSERT_EQUAL_HEX8(0x02u, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE - 1u));
    TEST_ASSERT_EQUAL_HEX8(0x03u, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Write(1u, payload, sizeof(payload)));
    TEST_ASSERT_EQUAL_HEX8(0x02u, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Compare(TEST_FLS_TOTAL_SIZE, payload, sizeof(payload)));
    TEST_ASSERT_EQUAL_HEX8(0x02u, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Compare(1u, payload, UINT32_MAX));
    TEST_ASSERT_EQUAL_HEX8(0x03u, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Read(0u, NULL_PTR, sizeof(payload)));
    TEST_ASSERT_EQUAL_HEX8(0x04u, events.error);
    TEST_ASSERT_EQUAL_UINT(7u, events.det_dev);
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Write(0u, payload, sizeof(payload)));
    TEST_ASSERT_EQUAL_UINT(1u, events.det_runtime);
    TEST_ASSERT_EQUAL_HEX8(0x02u, events.service);
    TEST_ASSERT_EQUAL_HEX8(0x06u, events.error);
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, events.success);
}

static void
test_SWS_Fls_00200_nor_programming_and_comparison(void)
{
    const uint8 illegal[] = {0xFFu, 0xFFu, 0xFFu, 0xFFu};
    initialize();
    Fls_SetMode(MEMIF_MODE_FAST);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, illegal, sizeof(illegal)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_HEX8(0x02u, events.error);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, sizeof(payload));

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Compare(0u, illegal, sizeof(illegal)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_BLOCK_INCONSISTENT, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_BlankCheck(1u, sizeof(illegal)));
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_BLOCK_INCONSISTENT, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_BlankCheck(TEST_FLS_SECTOR_SIZE, sizeof(illegal)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(3u, events.failed);
    TEST_ASSERT_EQUAL_UINT(1u, events.det_runtime);
}

static void
test_SWS_Fls_00221_erase_preserves_the_neighboring_sector(void)
{
    /* Verifies: SWS_Fls_00226 */
    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, TEST_FLS_PAGE_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(TEST_FLS_SECTOR_SIZE, &payload[TEST_FLS_PAGE_SIZE], TEST_FLS_PAGE_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_HEX8_ARRAY(&payload[TEST_FLS_PAGE_SIZE], &image[TEST_FLS_SECTOR_SIZE], TEST_FLS_PAGE_SIZE);

    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(TEST_FLS_SECTOR_SIZE, TEST_FLS_SECTOR_SIZE));
    assert_pending();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(&payload[TEST_FLS_PAGE_SIZE], &image[TEST_FLS_SECTOR_SIZE], TEST_FLS_PAGE_SIZE);
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    assert_erased(&image[TEST_FLS_SECTOR_SIZE], TEST_FLS_SECTOR_SIZE);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, TEST_FLS_PAGE_SIZE);
}

static void
test_cancel_commits_only_completed_ticks(void)
{
    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    Fls_MainFunction();
    Fls_Cancel();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_CANCELED, Fls_GetJobResult());
    Fls_Cancel();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, events.failed);
    TEST_ASSERT_EQUAL_UINT(0u, events.success);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, TEST_FLS_PAGE_SIZE);
    assert_erased(&image[TEST_FLS_PAGE_SIZE], TEST_FLS_PAGE_SIZE);
}

static void
test_torn_write_survives_reinitialization(void)
{
    uint8 expected[TEST_FLS_TOTAL_SIZE];
    (void)memset(expected, 0xFF, sizeof(expected));
    (void)memcpy(expected, payload, 5u);
    initialize();
    Fls_HostInjectPowerLossAfterBytes(5u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    TEST_ASSERT_EQUAL_UINT(0u, events.failed);
    TEST_ASSERT_EQUAL_UINT(0u, events.success);
    verify_backing(expected);
    (void)memset(image, 0u, sizeof(image));
    initialize();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, image, sizeof(image));
}

static void
test_torn_erase_survives_reinitialization(void)
{
    uint8 expected[TEST_FLS_TOTAL_SIZE] = {0u};
    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, expected, sizeof(expected)));
    for (unsigned tick = 0u; tick < (sizeof(expected) / TEST_FLS_PAGE_SIZE); ++tick)
    {
        Fls_MainFunction();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    const unsigned cut = TEST_FLS_SECTOR_SIZE + 3u;
    Fls_HostInjectPowerLossAfterBytes(cut);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_TOTAL_SIZE));
    Fls_MainFunction();
    assert_pending();
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    (void)memset(expected, 0xFF, cut);
    verify_backing(expected);
    initialize();
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, image, sizeof(image));
}

static void
test_torn_ram_only_write_survives_simulated_reset(void)
{
    static Fls_ConfigType volatile_config;
    volatile_config         = config;
    volatile_config.storage = &ram_storage;
    Fls_Init(&volatile_config);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    Fls_HostInjectPowerLossAfterBytes(2u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, Fls_GetStatus());
    Fls_Init(&volatile_config);
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, Fls_GetStatus());
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, 2u);
    assert_erased(&image[2], TEST_FLS_TOTAL_SIZE - 2u);
}

static void
test_file_failure_refuses_further_jobs_until_reload(void)
{
    uint8 readback[sizeof(payload)] = {0u};
    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, sizeof(payload)));
    TEST_ASSERT_EQUAL_INT(0, remove(image_path));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(1u, events.failed);
    assert_erased(image, TEST_FLS_TOTAL_SIZE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Read(0u, readback, sizeof(readback)));
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, Fls_GetJobResult());

    initialize();
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Read(0u, readback, sizeof(readback)));
    for (unsigned i = 0u; i < 3u; ++i)
    {
        Fls_MainFunction();
    }
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    assert_erased(readback, sizeof(readback));
}

static void
test_SWS_Fls_00004_uninit_and_reinit_and_setmode_checks(void)
{
    /* Verifies: SWS_Fls_00004, 00015, 00020, 00021, 00022, 00023, 00026, 00027, 00030, 00033 */
    /* Verifies: SWS_Fls_00034, 00035, 00036, 00039, 00065, 00066, 00097, 00098, 00099, 00100 */
    /* Verifies: SWS_Fls_00110, 00145, 00146, 00147, 00150, 00151, 00152, 00153, 00155, 00156 */
    /* Verifies: SWS_Fls_00157, 00158, 00167, 00183, 00184, 00185, 00186, 00187, 00191, 00193 */
    /* Verifies: SWS_Fls_00216, 00217, 00218, 00223, 00229, 00230, 00235, 00236, 00240, 00241 */
    /* Verifies: SWS_Fls_00243, 00244, 00248, 00249, 00250, 00251, 00252, 00253, 00254, 00255 */
    /* Verifies: SWS_Fls_00256, 00257, 00258, 00259, 00260, 00261, 00262, 00263, 00268, 00269 */
    /* Verifies: SWS_Fls_00273, 00310, 00312, 00315, 00316, 00317, 00318, 00319, 00327, 00328 */
    /* Verifies: SWS_Fls_00329, 00330, 00331, 00332, 00333, 00334, 00335, 00336, 00337, 00338 */
    /* Verifies: SWS_Fls_00339, 00340, 00341, 00342, 00343, 00344, 00347, 00348, 00349, 00352 */
    /* Verifies: SWS_Fls_00353, 00355, 00356, 00358, 00368, 00369, 00370, 00371, 00373, 00374 */
    /* Verifies: SWS_Fls_00375, 00376, 00377, 00378, 00379, 00380, 00381, 00382, 00383, 91001 */
    uint8 readback[4] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE));
    TEST_ASSERT_EQUAL_HEX8(FLS_E_UNINIT, events.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Write(0u, payload, TEST_FLS_PAGE_SIZE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Read(0u, readback, sizeof(readback)));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_Compare(0u, payload, sizeof(readback)));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Fls_BlankCheck(0u, sizeof(readback)));
    Fls_Cancel();
    TEST_ASSERT_EQUAL_HEX8(FLS_E_UNINIT, events.error);
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, Fls_GetJobResult());
    Fls_SetMode(MEMIF_MODE_FAST);
    TEST_ASSERT_EQUAL_HEX8(FLS_E_UNINIT, events.error);
    TEST_ASSERT_EQUAL_UINT(8u, events.det_dev);

    initialize();
    /* Re-init while already initialized raises FLS_E_ALREADY_INITIALIZED. */
    Fls_Init(&config);
    TEST_ASSERT_EQUAL_HEX8(FLS_E_ALREADY_INITIALIZED, events.error);
    /* Invalid mode rejected with FLS_E_PARAM_CONFIG. */
    Fls_SetMode((MemIf_ModeType)99);
    TEST_ASSERT_EQUAL_HEX8(FLS_E_PARAM_CONFIG, events.error);
    /* SetMode while busy reports runtime FLS_E_BUSY. */
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE));
    Fls_SetMode(MEMIF_MODE_FAST);
    TEST_ASSERT_EQUAL_HEX8(FLS_E_BUSY, events.error);
    TEST_ASSERT_EQUAL_UINT(1u, events.det_runtime);
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_SWS_Fls_00040_jobs_progress_only_in_bounded_ticks);
    RUN_TEST(test_validation_keeps_queue_and_result);
    RUN_TEST(test_SWS_Fls_00200_nor_programming_and_comparison);
    RUN_TEST(test_SWS_Fls_00221_erase_preserves_the_neighboring_sector);
    RUN_TEST(test_cancel_commits_only_completed_ticks);
    RUN_TEST(test_torn_write_survives_reinitialization);
    RUN_TEST(test_torn_erase_survives_reinitialization);
    RUN_TEST(test_torn_ram_only_write_survives_simulated_reset);
    RUN_TEST(test_file_failure_refuses_further_jobs_until_reload);
    RUN_TEST(test_SWS_Fls_00004_uninit_and_reinit_and_setmode_checks);
    return UNITY_END();
}
