/** @file Known-answer and continuation tests for the delivered CRC routines. */
#include "Crc.h"
#include "unity.h"

/* Standard CRC check message, using the ASCII octets of "123456789". */
static const uint8 check_message[] =
    {0x31u, 0x32u, 0x33u, 0x34u, 0x35u, 0x36u, 0x37u, 0x38u, 0x39u};

void setUp(void)
{
}

void tearDown(void)
{
}

static void test_SWS_Crc_00018_imports_standard_version_type(void)
{
    const Std_VersionInfoType version = {.moduleID = CRC_MODULE_ID};
    TEST_ASSERT_EQUAL_UINT(201u, version.moduleID);
}

/* Verifies: SWS_Crc_00030, 00032, 00073, 00042, 00044, 00075, 00002, 00015, 00077,
 * 00003, 00016, 00081, 00014. The first call must ignore the supplied seed.
 */
static void test_SWS_Crc_00031_SWS_Crc_00043_SWS_Crc_00019_SWS_Crc_00020_check_values(void)
{
    uint8 (*const crc8)(const uint8 *, uint32, uint8, boolean)    = Crc_CalculateCRC8;
    uint8 (*const crc8h2f)(const uint8 *, uint32, uint8, boolean) = Crc_CalculateCRC8H2F;
    uint16 (*const crc16)(const uint8 *, uint32, uint16, boolean) = Crc_CalculateCRC16;
    uint32 (*const crc32)(const uint8 *, uint32, uint32, boolean) = Crc_CalculateCRC32;
    const uint32 length                                           = sizeof(check_message);

    TEST_ASSERT_EQUAL_HEX8(0x4Bu, crc8(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX8(0xDFu, crc8h2f(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, crc16(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, crc32(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX64(
        0x995DC9BBDF1939FAu,
        Crc_CalculateCRC64(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX32(0x4DB36B68u, Crc_CalculateCRC32P76(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX32(0x1697D06Au, Crc_CalculateCRC32P4(check_message, length, 0xA5u, TRUE));
    TEST_ASSERT_EQUAL_HEX16(0xBB3Du, Crc_CalculateCRC16ARC(check_message, length, 0xA5u, TRUE));
}

/* Verifies: SWS_Crc_00067, 00068, 00069, 00071, 00079, 00080
 * Verifies: SWS_Crc_00056, 00057, 00058, 00059, 00083, 00084
 * Verifies: SWS_Crc_00061, 00062, 00063, 00064, 00085, 00086
 * Verifies: SWS_Crc_00087, 00088, 00089, 00090, 00091, 00092
 * Verifies: SWS_Crc_00052, 00053, 00054, 00055 */
static void test_SWS_Crc_00074_SWS_Crc_00076_SWS_Crc_00078_SWS_Crc_00082_r24_11_vectors(void)
{
    static const struct
    {
        uint8  data[9];
        uint32 length;
        uint8  crc8;
        uint8  crc8h2f;
        uint16 crc16;
        uint32 crc32;
        uint16 arc;
        uint32 p4;
        uint32 p76;
        uint64 crc64;
    } vectors[] = {
        {{0x00u, 0x00u, 0x00u, 0x00u},
         4u,
         0x59u,
         0x12u,
         0x84C0u,
         0x2144DF1Cu,
         0x0000u,
         0x6FB32240u,
         0xFFD18D4Du,
         0xF4A586351E1B9F4Bu},
        {{0xF2u, 0x01u, 0x83u},
         3u,
         0x37u,
         0xC2u,
         0xD374u,
         0x24AB9D77u,
         0xC2E1u,
         0x4F721A25u,
         0x22E39B5Du,
         0x319C27668164F1C6u},
        {{0x0Fu, 0xAAu, 0x00u, 0x55u},
         4u,
         0x79u,
         0xC6u,
         0x2023u,
         0xB6C9B287u,
         0x0BE3u,
         0x20662DF8u,
         0x1E7F978Eu,
         0x54C5D0F7667C1575u},
        {{0x00u, 0xFFu, 0x55u, 0x11u},
         4u,
         0xB8u,
         0x77u,
         0xB8F9u,
         0x32A06212u,
         0x6CCFu,
         0x9BD7996Eu,
         0xE3574865u,
         0xA63822BE7E0704E6u},
        {{0x33u, 0x22u, 0x55u, 0xAAu, 0xBBu, 0xCCu, 0xDDu, 0xEEu, 0xFFu},
         9u,
         0xCBu,
         0x11u,
         0xF53Fu,
         0xB0AE863Du,
         0xAE98u,
         0xA65A343Du,
         0x09ADD524u,
         0x701ECEB219A8E5D5u},
        {{0x92u, 0x6Bu, 0x55u},
         3u,
         0x8Cu,
         0x33u,
         0x0745u,
         0x9CDEA29Bu,
         0xE24Eu,
         0xEE688A78u,
         0x93057FCDu,
         0x5FAA96A9B59F3E4Eu},
        {{0xFFu, 0xFFu, 0xFFu, 0xFFu},
         4u,
         0x74u,
         0x6Cu,
         0x1D0Fu,
         0xFFFFFFFFu,
         0x9401u,
         0xFFFFFFFFu,
         0x00000000u,
         0xFFFFFFFF00000000u},
    };

    for (size_t i = 0u; i < sizeof(vectors) / sizeof(vectors[0]); ++i)
    {
        const uint8 *data   = vectors[i].data;
        const uint32 length = vectors[i].length;
        TEST_ASSERT_EQUAL_HEX8(vectors[i].crc8, Crc_CalculateCRC8(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX8(vectors[i].crc8h2f, Crc_CalculateCRC8H2F(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX16(vectors[i].crc16, Crc_CalculateCRC16(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX32(vectors[i].crc32, Crc_CalculateCRC32(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX64(vectors[i].crc64, Crc_CalculateCRC64(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX32(vectors[i].p76, Crc_CalculateCRC32P76(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX32(vectors[i].p4, Crc_CalculateCRC32P4(data, length, 0u, TRUE));
        TEST_ASSERT_EQUAL_HEX16(vectors[i].arc, Crc_CalculateCRC16ARC(data, length, 0u, TRUE));
    }
}

static void test_SWS_Crc_00041_can_resume_at_every_byte_boundary(void)
{
    const uint32 length = sizeof(check_message);
    for (uint32 split = 0u; split < length; ++split)
    {
        const uint8 *tail      = &check_message[split];
        const uint32 remaining = length - split;
        const uint8  crc8      = Crc_CalculateCRC8(check_message, split, 0u, TRUE);
        const uint8  crc8h2f   = Crc_CalculateCRC8H2F(check_message, split, 0u, TRUE);
        const uint16 crc16     = Crc_CalculateCRC16(check_message, split, 0u, TRUE);
        const uint32 crc32     = Crc_CalculateCRC32(check_message, split, 0u, TRUE);
        const uint64 crc64     = Crc_CalculateCRC64(check_message, split, 0u, TRUE);
        const uint32 p76       = Crc_CalculateCRC32P76(check_message, split, 0u, TRUE);
        const uint32 p4        = Crc_CalculateCRC32P4(check_message, split, 0u, TRUE);
        const uint16 arc       = Crc_CalculateCRC16ARC(check_message, split, 0u, TRUE);

        TEST_ASSERT_EQUAL_HEX8(0x4Bu, Crc_CalculateCRC8(tail, remaining, crc8, FALSE));
        TEST_ASSERT_EQUAL_HEX8(0xDFu, Crc_CalculateCRC8H2F(tail, remaining, crc8h2f, FALSE));
        TEST_ASSERT_EQUAL_HEX16(0x29B1u, Crc_CalculateCRC16(tail, remaining, crc16, FALSE));
        TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, Crc_CalculateCRC32(tail, remaining, crc32, FALSE));
        TEST_ASSERT_EQUAL_HEX64(
            0x995DC9BBDF1939FAu,
            Crc_CalculateCRC64(tail, remaining, crc64, FALSE));
        TEST_ASSERT_EQUAL_HEX32(0x4DB36B68u, Crc_CalculateCRC32P76(tail, remaining, p76, FALSE));
        TEST_ASSERT_EQUAL_HEX32(0x1697D06Au, Crc_CalculateCRC32P4(tail, remaining, p4, FALSE));
        TEST_ASSERT_EQUAL_HEX16(0xBB3Du, Crc_CalculateCRC16ARC(tail, remaining, arc, FALSE));
    }
}

static void crc_empty_continuation_preserves_previous_result(void)
{
    TEST_ASSERT_EQUAL_HEX8(0x4Bu, Crc_CalculateCRC8(check_message, 0u, 0x4Bu, FALSE));
    TEST_ASSERT_EQUAL_HEX8(0xDFu, Crc_CalculateCRC8H2F(check_message, 0u, 0xDFu, FALSE));
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, Crc_CalculateCRC16(check_message, 0u, 0x29B1u, FALSE));
    TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, Crc_CalculateCRC32(check_message, 0u, 0xCBF43926u, FALSE));
    TEST_ASSERT_EQUAL_HEX64(
        0x995DC9BBDF1939FAu,
        Crc_CalculateCRC64(check_message, 0u, 0x995DC9BBDF1939FAu, FALSE));
    TEST_ASSERT_EQUAL_HEX32(
        0x4DB36B68u,
        Crc_CalculateCRC32P76(check_message, 0u, 0x4DB36B68u, FALSE));
    TEST_ASSERT_EQUAL_HEX32(
        0x1697D06Au,
        Crc_CalculateCRC32P4(check_message, 0u, 0x1697D06Au, FALSE));
    TEST_ASSERT_EQUAL_HEX16(0xBB3Du, Crc_CalculateCRC16ARC(check_message, 0u, 0xBB3Du, FALSE));
}

/* Verifies: SWS_Crc_00011, 00021, 00048 */
static void test_crc_version(void)
{
    Std_VersionInfoType versions[2] = {0};
    uint32              index       = 0u;
    Crc_GetVersionInfo(NULL_PTR);
    Crc_GetVersionInfo(&versions[index++]);
    TEST_ASSERT_EQUAL_UINT(1u, index);
    TEST_ASSERT_EQUAL_UINT(201u, versions[0].moduleID);
    TEST_ASSERT_EQUAL_UINT(0u, versions[0].vendorID);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MAJOR_VERSION, versions[0].sw_major_version);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MINOR_VERSION, versions[0].sw_minor_version);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_PATCH_VERSION, versions[0].sw_patch_version);
}

/* This target links Crc without any other BSW module.
 * Verifies: SWS_Crc_00072
 */
int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_Crc_00018_imports_standard_version_type);
    RUN_TEST(test_SWS_Crc_00031_SWS_Crc_00043_SWS_Crc_00019_SWS_Crc_00020_check_values);
    RUN_TEST(test_SWS_Crc_00074_SWS_Crc_00076_SWS_Crc_00078_SWS_Crc_00082_r24_11_vectors);
    RUN_TEST(test_SWS_Crc_00041_can_resume_at_every_byte_boundary);
    RUN_TEST(crc_empty_continuation_preserves_previous_result);
    RUN_TEST(test_crc_version);
    return UNITY_END();
}
