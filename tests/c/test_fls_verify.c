/** @file Verify Fls erase-before-write and write verification runtime error paths. */
#include "Det.h"
#include "Fls.h"
#include "Fls_Cfg.h"
#include "Fls_HostSector.h"
#include "SchM_Fls.h"
#include "unity.h"

#include <string.h>

static uint8                 image[TEST_FLS_TOTAL_SIZE];
static const uint8           payload[TEST_FLS_PAGE_SIZE] = {0x12u, 0x34u, 0x56u, 0x78u};
static const Fls_StorageType ram_storage                 = {image, NULL_PTR};
static struct
{
    unsigned rt_count;
    uint8    last_error;
    unsigned err_cb;
    unsigned ok_cb;
} obs;

static void
on_ok(void)
{
    ++obs.ok_cb;
}
static void
on_err(void)
{
    ++obs.err_cb;
}

static const Fls_ConfigType cfg = {
    TEST_FLS_TOTAL_SIZE,
    TEST_FLS_SECTOR_SIZE,
    TEST_FLS_PAGE_SIZE,
    {TEST_FLS_SLOW_READ, TEST_FLS_PAGE_SIZE },
    {TEST_FLS_FAST_READ, TEST_FLS_FAST_WRITE},
    MEMIF_MODE_SLOW,
    on_ok,
    on_err,
    &ram_storage
};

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
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_FAIL_MESSAGE("Unexpected DET dev error");
    return E_NOT_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_EQUAL_UINT(FLS_MODULE_ID, ModuleId);
    (void)InstanceId;
    (void)ApiId;
    ++obs.rt_count;
    obs.last_error = ErrorId;
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Fls_Init(&cfg);
}

void
tearDown(void)
{
    if (Fls_GetStatus() != MEMIF_UNINIT)
    {
        Fls_HostInjectPowerLossAfterBytes(0u);
        (void)Fls_Erase(0u, TEST_FLS_SECTOR_SIZE);
        Fls_MainFunction();
    }
}

static void
test_SWS_Fls_00055_erase_and_write_verification(void)
{
    /* Verifies: SWS_Fls_00055, 00056, 00313, 00314 */
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, TEST_FLS_PAGE_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(1u, obs.ok_cb);
    TEST_ASSERT_EQUAL_UINT(0u, obs.rt_count);

    /* Writing again without erasing triggers FLS_E_VERIFY_ERASE_FAILED (0x07). */
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, TEST_FLS_PAGE_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(1u, obs.rt_count);
    TEST_ASSERT_EQUAL_HEX8(FLS_E_VERIFY_ERASE_FAILED, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(1u, obs.err_cb);

    /* Erasing restores blank state so subsequent write succeeds with write verification. */
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Erase(0u, TEST_FLS_SECTOR_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_UINT(E_OK, Fls_Write(0u, payload, TEST_FLS_PAGE_SIZE));
    Fls_MainFunction();
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, Fls_GetJobResult());
    TEST_ASSERT_EQUAL_HEX8_ARRAY(payload, image, TEST_FLS_PAGE_SIZE);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_SWS_Fls_00055_erase_and_write_verification);
    return UNITY_END();
}
