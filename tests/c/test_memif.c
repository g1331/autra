/** @file Exercise MemIf multi-device routing, broadcast status aggregation and DET errors. */
#include "Det.h"
#include "MemIf.h"
#include "unity.h"

#include <string.h>

typedef struct
{
    unsigned            calls;
    uint16              last_block;
    uint16              last_offset;
    uint16              last_length;
    MemIf_StatusType    status;
    MemIf_JobResultType result;
    Std_ReturnType      rc;
} FakeDeviceType;

static FakeDeviceType dev0;
static FakeDeviceType dev1;
static struct
{
    unsigned count;
    uint16   module_id;
    uint8    instance_id;
    uint8    api_id;
    uint8    error_id;
} det_log;

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    ++det_log.count;
    det_log.module_id   = ModuleId;
    det_log.instance_id = InstanceId;
    det_log.api_id      = ApiId;
    det_log.error_id    = ErrorId;
    return E_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    TEST_FAIL_MESSAGE("Unexpected MemIf runtime error");
    return E_NOT_OK;
}

static Std_ReturnType d0_read(uint16 b, uint16 o, uint8 *p, uint16 l)
{
    (void)p;
    ++dev0.calls;
    dev0.last_block  = b;
    dev0.last_offset = o;
    dev0.last_length = l;
    return dev0.rc;
}
static Std_ReturnType d0_write(uint16 b, const uint8 *p)
{
    (void)p;
    ++dev0.calls;
    dev0.last_block = b;
    return dev0.rc;
}
static void d0_cancel(void)
{
    ++dev0.calls;
}
static MemIf_StatusType d0_status(void)
{
    return dev0.status;
}
static MemIf_JobResultType d0_result(void)
{
    return dev0.result;
}
static Std_ReturnType d0_invalidate(uint16 b)
{
    ++dev0.calls;
    dev0.last_block = b;
    return dev0.rc;
}
static Std_ReturnType d0_erase_imm(uint16 b)
{
    ++dev0.calls;
    dev0.last_block = b;
    return dev0.rc;
}

static Std_ReturnType d1_read(uint16 b, uint16 o, uint8 *p, uint16 l)
{
    (void)p;
    ++dev1.calls;
    dev1.last_block  = b;
    dev1.last_offset = o;
    dev1.last_length = l;
    return dev1.rc;
}
static Std_ReturnType d1_write(uint16 b, const uint8 *p)
{
    (void)p;
    ++dev1.calls;
    dev1.last_block = b;
    return dev1.rc;
}
static void d1_cancel(void)
{
    ++dev1.calls;
}
static MemIf_StatusType d1_status(void)
{
    return dev1.status;
}
static MemIf_JobResultType d1_result(void)
{
    return dev1.result;
}
static Std_ReturnType d1_invalidate(uint16 b)
{
    ++dev1.calls;
    dev1.last_block = b;
    return dev1.rc;
}
static Std_ReturnType d1_erase_imm(uint16 b)
{
    ++dev1.calls;
    dev1.last_block = b;
    return dev1.rc;
}

static const MemIf_DeviceConfigType memif_devices[2] = {
    {0u, d0_read, d0_write, d0_cancel, d0_status, d0_result, d0_invalidate, d0_erase_imm},
    {1u, d1_read, d1_write, d1_cancel, d1_status, d1_result, d1_invalidate, d1_erase_imm},
};

#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
const MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MemIf_ConfigType
    MemIf_Config = {memif_devices, 2u, TRUE};
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

void setUp(void)
{
    (void)memset(&dev0, 0, sizeof(dev0));
    (void)memset(&dev1, 0, sizeof(dev1));
    (void)memset(&det_log, 0, sizeof(det_log));
    dev0.status = MEMIF_IDLE;
    dev1.status = MEMIF_IDLE;
    dev0.result = MEMIF_JOB_OK;
    dev1.result = MEMIF_JOB_OK;
    dev0.rc     = E_OK;
    dev1.rc     = E_OK;
}

void tearDown(void)
{
}

/* Verifies: SWS_MemIf_00017, 00039, 00040, 00041, 00042, 00043, 00044, 00046 */
static void test_routes_all_services_by_device_index(void)
{
    uint8 buf[4] = {1u, 2u, 3u, 4u};
    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Read(0u, 10u, 2u, buf, 4u));
    TEST_ASSERT_EQUAL_UINT(1u, dev0.calls);
    TEST_ASSERT_EQUAL_UINT(10u, dev0.last_block);
    TEST_ASSERT_EQUAL_UINT(2u, dev0.last_offset);
    TEST_ASSERT_EQUAL_UINT(4u, dev0.last_length);
    TEST_ASSERT_EQUAL_UINT(0u, dev1.calls);

    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_Write(1u, 20u, buf));
    TEST_ASSERT_EQUAL_UINT(1u, dev1.calls);
    TEST_ASSERT_EQUAL_UINT(20u, dev1.last_block);

    MemIf_Cancel(0u);
    TEST_ASSERT_EQUAL_UINT(2u, dev0.calls);

    dev1.result = MEMIF_BLOCK_INVALID;
    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_OK, MemIf_GetJobResult(0u));
    TEST_ASSERT_EQUAL_INT(MEMIF_BLOCK_INVALID, MemIf_GetJobResult(1u));

    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_InvalidateBlock(1u, 21u));
    TEST_ASSERT_EQUAL_UINT(21u, dev1.last_block);

    TEST_ASSERT_EQUAL_UINT(E_OK, MemIf_EraseImmediateBlock(0u, 11u));
    TEST_ASSERT_EQUAL_UINT(11u, dev0.last_block);
    TEST_ASSERT_EQUAL_UINT(0u, det_log.count);
}

static void test_broadcast_status_follows_r24_11_precedence(void)
{
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, MemIf_GetStatus(MEMIF_BROADCAST_ID));

    dev1.status = MEMIF_BUSY_INTERNAL;
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY_INTERNAL, MemIf_GetStatus(MEMIF_BROADCAST_ID));

    dev0.status = MEMIF_BUSY;
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, MemIf_GetStatus(MEMIF_BROADCAST_ID));

    dev1.status = MEMIF_UNINIT;
    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, MemIf_GetStatus(MEMIF_BROADCAST_ID));

    dev0.status = MEMIF_IDLE;
    dev1.status = MEMIF_BUSY;
    TEST_ASSERT_EQUAL_INT(MEMIF_IDLE, MemIf_GetStatus(0u));
    TEST_ASSERT_EQUAL_INT(MEMIF_BUSY, MemIf_GetStatus(1u));
}

/* Verifies: SWS_MemIf_00022, 00023, 00024, 00048 */
static void test_invalid_device_reports_det_and_rejects(void)
{
    uint8 buf[4] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemIf_Read(2u, 1u, 0u, buf, 4u));
    TEST_ASSERT_EQUAL_UINT(1u, det_log.count);
    TEST_ASSERT_EQUAL_UINT(MEMIF_MODULE_ID, det_log.module_id);
    TEST_ASSERT_EQUAL_HEX8(0x02u, det_log.api_id);
    TEST_ASSERT_EQUAL_HEX8(MEMIF_E_PARAM_DEVICE, det_log.error_id);

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemIf_Write(2u, 1u, buf));
    TEST_ASSERT_EQUAL_HEX8(0x03u, det_log.api_id);

    MemIf_Cancel(2u);
    TEST_ASSERT_EQUAL_HEX8(0x04u, det_log.api_id);

    TEST_ASSERT_EQUAL_INT(MEMIF_UNINIT, MemIf_GetStatus(2u));
    TEST_ASSERT_EQUAL_HEX8(0x05u, det_log.api_id);

    TEST_ASSERT_EQUAL_INT(MEMIF_JOB_FAILED, MemIf_GetJobResult(2u));
    TEST_ASSERT_EQUAL_HEX8(0x06u, det_log.api_id);

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemIf_InvalidateBlock(2u, 1u));
    TEST_ASSERT_EQUAL_HEX8(0x07u, det_log.api_id);

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, MemIf_EraseImmediateBlock(2u, 1u));
    TEST_ASSERT_EQUAL_HEX8(0x09u, det_log.api_id);
    TEST_ASSERT_EQUAL_UINT(7u, det_log.count);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_routes_all_services_by_device_index);
    RUN_TEST(test_broadcast_status_follows_r24_11_precedence);
    RUN_TEST(test_invalid_device_reports_det_and_rejects);
    return UNITY_END();
}
