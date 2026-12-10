/** @file Known-answer and continuation tests for the delivered CRC routines. */
#include "Crc.h"
#include "unity.h"

/* Standard CRC check message, using the ASCII octets of "123456789". */
static const uint8 check_message[] =
    {0x31u, 0x32u, 0x33u, 0x34u, 0x35u, 0x36u, 0x37u, 0x38u, 0x39u};

void setUp(void) {}

void tearDown(void) {}

static void crc_matches_known_check_values(void)
{
    const uint32 length = sizeof(check_message);
    TEST_ASSERT_EQUAL_HEX8(0x4Bu, Crc_CalculateCRC8(check_message, length, 0u, TRUE));
    TEST_ASSERT_EQUAL_HEX8(0xDFu, Crc_CalculateCRC8H2F(check_message, length, 0u, TRUE));
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, Crc_CalculateCRC16(check_message, length, 0u, TRUE));
    TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, Crc_CalculateCRC32(check_message, length, 0u, TRUE));
}

static void crc_can_resume_at_every_byte_boundary(void)
{
    const uint32 length = sizeof(check_message);
    for (uint32 split = 0u; split < length; ++split) {
        const uint8 *tail = &check_message[split];
        const uint32 remaining = length - split;
        const uint8 crc8 = Crc_CalculateCRC8(check_message, split, 0u, TRUE);
        const uint8 crc8h2f = Crc_CalculateCRC8H2F(check_message, split, 0u, TRUE);
        const uint16 crc16 = Crc_CalculateCRC16(check_message, split, 0u, TRUE);
        const uint32 crc32 = Crc_CalculateCRC32(check_message, split, 0u, TRUE);

        TEST_ASSERT_EQUAL_HEX8(0x4Bu, Crc_CalculateCRC8(tail, remaining, crc8, FALSE));
        TEST_ASSERT_EQUAL_HEX8(0xDFu, Crc_CalculateCRC8H2F(tail, remaining, crc8h2f, FALSE));
        TEST_ASSERT_EQUAL_HEX16(0x29B1u, Crc_CalculateCRC16(tail, remaining, crc16, FALSE));
        TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, Crc_CalculateCRC32(tail, remaining, crc32, FALSE));
    }
}

static void crc_empty_continuation_preserves_previous_result(void)
{
    TEST_ASSERT_EQUAL_HEX8(0x4Bu, Crc_CalculateCRC8(check_message, 0u, 0x4Bu, FALSE));
    TEST_ASSERT_EQUAL_HEX8(0xDFu, Crc_CalculateCRC8H2F(check_message, 0u, 0xDFu, FALSE));
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, Crc_CalculateCRC16(check_message, 0u, 0x29B1u, FALSE));
    TEST_ASSERT_EQUAL_HEX32(0xCBF43926u, Crc_CalculateCRC32(check_message, 0u, 0xCBF43926u, FALSE));
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(crc_matches_known_check_values);
    RUN_TEST(crc_can_resume_at_every_byte_boundary);
    RUN_TEST(crc_empty_continuation_preserves_previous_result);
    return UNITY_END();
}
