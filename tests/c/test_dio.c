/** @file Exercise Dio channels, ports, channel groups, flip, DET checks, and host bridge. */
#include "Dio.h"
#include "Dio_Host.h"
#include "Det.h"
#include "SchM_Dio.h"
#include "unity.h"

#include <string.h>

static const Dio_PortConfigType test_ports[] = {{0u}, {1u}};

static const Dio_ChannelConfigType test_channels[] = {
    {0u, 0u, 0u},
    {3u, 0u, 3u},
    {34u, 1u, 2u},
};

#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ConfigType Dio_Config = {
    .ports            = test_ports,
    .port_count       = 2u,
    .channels         = test_channels,
    .channel_count    = 3u,
    .dev_error_detect = TRUE,
    .flip_channel_api = TRUE,
    .version_info_api = TRUE,
};
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

static struct
{
    unsigned det_count;
    uint8    last_api;
    uint8    last_error;
    boolean  held;
} obs;

void
SchM_Enter_Dio_DIO_STATE(void)
{
    TEST_ASSERT_FALSE(obs.held);
    obs.held = TRUE;
}

void
SchM_Exit_Dio_DIO_STATE(void)
{
    TEST_ASSERT_TRUE(obs.held);
    obs.held = FALSE;
}

Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    TEST_ASSERT_FALSE(obs.held);
    TEST_ASSERT_EQUAL_UINT16(DIO_MODULE_ID, ModuleId);
    TEST_ASSERT_EQUAL_UINT8(0u, InstanceId);
    ++obs.det_count;
    obs.last_api   = ApiId;
    obs.last_error = ErrorId;
    return E_OK;
}

void
setUp(void)
{
    (void)memset(&obs, 0, sizeof(obs));
    Dio_HostReset();
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(obs.held);
}

/* Verifies: SWS_Dio_00006, 00011, 00027, 00028, 00089, 00189, 00191 */
static void
test_version_channel_and_flip(void)
{
    Std_VersionInfoType ver      = {0};
    Dio_LevelType       observed = STD_LOW;

    Dio_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(DIO_MODULE_ID, ver.moduleID);

    Dio_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_POINTER, obs.last_error);

    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(0u));
    Dio_WriteChannel(0u, STD_HIGH);
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_ReadChannel(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostGetChannelLevel(0u, &observed));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, observed);

    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_FlipChannel(0u));
    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(0u));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_FlipChannel(0u));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_ReadChannel(0u));
    Dio_WriteChannel(0u, STD_LOW);
    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(0u));

    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostInjectChannelLevel(34u, STD_HIGH));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_ReadChannel(34u));
    TEST_ASSERT_EQUAL_UINT32(0x00000004u, Dio_ReadPort(1u));
}

/* Verifies: SWS_Dio_00007, 00008, 00013, 00014, 00031, 00034, 00037, 00039
 * Verifies: SWS_Dio_00051, 00084, 00090, 00091, 00092, 00093 */
static void
test_ports_channel_groups_and_det(void)
{
    const Dio_ChannelGroupType nibble     = {0x000000F0u, 4u, 0u};
    const Dio_ChannelGroupType bad_port   = {0x0000000Fu, 0u, 99u};
    const Dio_ChannelGroupType bad_offset = {0x0000000Fu, 32u, 0u};
    Dio_PortLevelType          port_val   = 0u;

    Dio_WritePort(0u, 0x00000009u);
    TEST_ASSERT_EQUAL_UINT32(0x00000009u, Dio_ReadPort(0u));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_ReadChannel(0u));
    TEST_ASSERT_EQUAL_UINT8(STD_HIGH, Dio_ReadChannel(3u));

    Dio_WriteChannelGroup(&nibble, 0xFAu);
    TEST_ASSERT_EQUAL_UINT32(0x0Au, Dio_ReadChannelGroup(&nibble));
    TEST_ASSERT_EQUAL_UINT32(0x000000A9u, Dio_ReadPort(0u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostGetPortLevel(0u, &port_val));
    TEST_ASSERT_EQUAL_UINT32(0x000000A9u, port_val);
    TEST_ASSERT_EQUAL_UINT8(E_OK, Dio_HostInjectPortLevel(0u, 0x52u));
    TEST_ASSERT_EQUAL_UINT32(0x52u, Dio_ReadPort(0u));
    TEST_ASSERT_EQUAL_UINT32(5u, Dio_ReadChannelGroup(&nibble));
    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(0u));

    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(999u));
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_CHANNEL_ID, obs.last_error);

    TEST_ASSERT_EQUAL_UINT32(0u, Dio_ReadPort(99u));
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_PORT_ID, obs.last_error);

    TEST_ASSERT_EQUAL_UINT32(0u, Dio_ReadChannelGroup(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_GROUP, obs.last_error);

    Dio_WriteChannelGroup(&bad_port, 1u);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_GROUP, obs.last_error);

    TEST_ASSERT_EQUAL_UINT32(0u, Dio_ReadChannelGroup(&bad_offset));
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_GROUP, obs.last_error);
}

/* Verifies: SWS_Dio_00074, 00075, 00119 */
static void
test_invalid_ids_preserve_port_latches(void)
{
    const Dio_ChannelGroupType bad_offset = {0xFu, 32u, 0u};
    Dio_WritePort(0u, 0x55u);
    Dio_WritePort(1u, 0xAAu);
    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_ReadChannel(1u));
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_CHANNEL_ID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(0x00u, obs.last_api);
    Dio_WriteChannel(1u, STD_HIGH);
    TEST_ASSERT_EQUAL_UINT8(0x01u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_CHANNEL_ID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT8(STD_LOW, Dio_FlipChannel(1u));
    TEST_ASSERT_EQUAL_UINT8(0x11u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_CHANNEL_ID, obs.last_error);
    TEST_ASSERT_EQUAL_UINT32(0u, Dio_ReadPort(2u));
    TEST_ASSERT_EQUAL_UINT8(0x02u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_PORT_ID, obs.last_error);
    Dio_WritePort(2u, 0u);
    TEST_ASSERT_EQUAL_UINT8(0x03u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_PORT_ID, obs.last_error);
    Dio_WriteChannelGroup(&bad_offset, 0u);
    TEST_ASSERT_EQUAL_UINT8(0x05u, obs.last_api);
    TEST_ASSERT_EQUAL_UINT8(DIO_E_PARAM_INVALID_GROUP, obs.last_error);
    TEST_ASSERT_EQUAL_UINT(6u, obs.det_count);
    TEST_ASSERT_EQUAL_UINT32(0x55u, Dio_ReadPort(0u));
    TEST_ASSERT_EQUAL_UINT32(0xAAu, Dio_ReadPort(1u));
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_version_channel_and_flip);
    RUN_TEST(test_ports_channel_groups_and_det);
    RUN_TEST(test_invalid_ids_preserve_port_latches);
    return UNITY_END();
}
