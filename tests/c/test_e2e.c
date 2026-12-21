/** @file R24-11 E2E public API, independent wire vectors and receiver transitions. */
#include "E2E_P01.h"
#include "E2E_P02.h"
#include "E2E_P05.h"
#include "E2E_SM.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

/* Verifies: SWS_E2E_00032, 00033 */
static void test_version(void)
{
    Std_VersionInfoType version = {0};
    E2E_GetVersionInfo(NULL_PTR);
    E2E_GetVersionInfo(&version);
    TEST_ASSERT_EQUAL_UINT16(207u, version.moduleID);
    TEST_ASSERT_EQUAL_UINT16(E2E_VENDOR_ID, version.vendorID);
    TEST_ASSERT_EQUAL_UINT8(E2E_SW_MAJOR_VERSION, version.sw_major_version);
    TEST_ASSERT_EQUAL_UINT8(E2E_SW_MINOR_VERSION, version.sw_minor_version);
    TEST_ASSERT_EQUAL_UINT8(E2E_SW_PATCH_VERSION, version.sw_patch_version);
}

/* Verifies: SWS_E2E_00166, 00385, 00386, 00158, 00390, 00389 */
static void test_p01(void)
{
    E2E_P01ConfigType config =
        {.DataLength = 64u, .DataID = 0x123u, .CounterOffset = 8u, .MaxDeltaCounterInit = 1u};
    E2E_P01ProtectStateType tx;
    E2E_P01CheckStateType rx;
    uint8 data[8] = {0, 0, 0, 0, 1, 0, 0, 0};
    const uint8 expected[8] = {0x51, 0, 0, 0, 1, 0, 0, 0};
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01ProtectInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01ProtectInit(&tx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01Protect(NULL_PTR, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01Protect(&config, NULL_PTR, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01CheckInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01CheckInit(&rx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01Check(NULL_PTR, &rx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P01Check(&config, NULL_PTR, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, data, 8);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_INITIAL, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_REPEATED, rx.Status);
    data[4] ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_WRONGCRC, rx.Status);
    data[4] ^= 1u;
    config.DataID ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_WRONGCRC, rx.Status);
    config.DataID ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_SYNC, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_OK, rx.Status);
    tx.Counter++;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_OKSOMELOST, rx.Status);
    tx.Counter += 3u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_WRONGSEQUENCE, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(1u, rx.LostData);
    rx.NewDataAvailable = FALSE;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P01Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P01STATUS_NONEWDATA, rx.Status);
    config.DataLength = 15u;
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P01Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P01Check(&config, &rx, data));
}

/* Verifies: SWS_E2E_00160, 00387, 00388, 00161, 00391, 00392 */
static void test_p02(void)
{
    E2E_P02ConfigType config = {
        .DataLength = 64u,
        .DataIDList =
            {0,
             0x11,
             0x22,
             0x33,
             0x44,
             0x55,
             0x66,
             0x77,
             0x88,
             0x99,
             0xaa,
             0xbb,
             0xcc,
             0xdd,
             0xee,
             0xff},
        .MaxDeltaCounterInit = 1u};
    E2E_P02ProtectStateType tx;
    E2E_P02CheckStateType rx;
    uint8 data[8] = {0, 0, 0, 0, 1, 0, 0, 0};
    const uint8 expected[8] = {0x69, 1, 0, 0, 1, 0, 0, 0};
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02ProtectInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02ProtectInit(&tx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02Protect(NULL_PTR, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02Protect(&config, NULL_PTR, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02CheckInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02CheckInit(&rx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02Check(NULL_PTR, &rx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P02Check(&config, NULL_PTR, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, data, 8);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_INITIAL, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_REPEATED, rx.Status);
    data[4] ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_WRONGCRC, rx.Status);
    data[4] ^= 1u;
    config.DataIDList[1] ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_WRONGCRC, rx.Status);
    config.DataIDList[1] ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_SYNC, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_OK, rx.Status);
    tx.Counter++;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_OKSOMELOST, rx.Status);
    tx.Counter += 3u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_WRONGSEQUENCE, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(1u, rx.LostData);
    rx.NewDataAvailable = FALSE;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P02Check(&config, &rx, data));
    TEST_ASSERT_EQUAL_INT(E2E_P02STATUS_NONEWDATA, rx.Status);
    config.DataLength = 15u;
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P02Protect(&config, &tx, data));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P02Check(&config, &rx, data));
}

/* Verifies: SWS_E2E_00446, 00447, 00448, 00449, 00450, 00451 */
static void test_p05(void)
{
    E2E_P05ConfigType config = {.DataLength = 64u, .DataID = 0x123u, .MaxDeltaCounter = 2u};
    E2E_P05ProtectStateType tx;
    E2E_P05CheckStateType rx;
    uint8 data[8] = {0, 0, 0, 0, 1, 0, 0, 0};
    const uint8 expected[8] = {0x0a, 0x37, 0, 0, 1, 0, 0, 0};
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05ProtectInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05ProtectInit(&tx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05Protect(NULL_PTR, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05Protect(&config, NULL_PTR, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05CheckInit(NULL_PTR));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05CheckInit(&rx));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05Check(NULL_PTR, &rx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_P05Check(&config, NULL_PTR, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, data, 8);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_OK, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_REPEATED, rx.Status);
    data[4] ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_ERROR, rx.Status);
    data[4] ^= 1u;
    config.DataID ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_ERROR, rx.Status);
    config.DataID ^= 1u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_OK, rx.Status);
    tx.Counter++;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_OKSOMELOST, rx.Status);
    tx.Counter += 3u;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_WRONGSEQUENCE, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, data, 8u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_OK, rx.Status);
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P05Protect(&config, &tx, data, 7u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P05Check(&config, &rx, data, 7u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P05Check(&config, &rx, NULL_PTR, 8u));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_P05Check(&config, &rx, NULL_PTR, 0u));
    TEST_ASSERT_EQUAL_INT(E2E_P05STATUS_NONEWDATA, rx.Status);
    config.DataLength = 15u;
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P05Protect(&config, &tx, data, 8u));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_P05Check(&config, &rx, data, 8u));
}

/* Verifies: SWS_E2E_00382, 00383, 00384, 00476, 00602, 00605, 00379, 00380, 00381, 00477, 00601,
 * 00606, 00452, 00453, 00454, 00603 */
static void test_mapping(void)
{
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_OK, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_OKSOMELOST, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_REPEATED,
        E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_REPEATED, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_WRONGSEQUENCE, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_NONEWDATA,
        E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_NONEWDATA, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_WRONGCRC, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P01MapStatusToSM(E_NOT_OK, E2E_P01STATUS_OK, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_SYNC, TRUE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_SYNC, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_INITIAL, TRUE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P01MapStatusToSM(E_OK, E2E_P01STATUS_INITIAL, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_OK, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_OKSOMELOST, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_REPEATED,
        E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_REPEATED, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_WRONGSEQUENCE, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_NONEWDATA,
        E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_NONEWDATA, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_WRONGCRC, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P02MapStatusToSM(E_NOT_OK, E2E_P02STATUS_OK, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_SYNC, TRUE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_SYNC, FALSE));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_INITIAL, TRUE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P02MapStatusToSM(E_OK, E2E_P02STATUS_INITIAL, FALSE));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_OK));
    TEST_ASSERT_EQUAL_INT(E2E_P_OK, E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_OKSOMELOST));
    TEST_ASSERT_EQUAL_INT(E2E_P_REPEATED, E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_REPEATED));
    TEST_ASSERT_EQUAL_INT(
        E2E_P_WRONGSEQUENCE,
        E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_WRONGSEQUENCE));
    TEST_ASSERT_EQUAL_INT(E2E_P_NONEWDATA, E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_NONEWDATA));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P05MapStatusToSM(E_OK, E2E_P05STATUS_ERROR));
    TEST_ASSERT_EQUAL_INT(E2E_P_ERROR, E2E_P05MapStatusToSM(E_NOT_OK, E2E_P05STATUS_OK));
}
/* Verifies: SWS_E2E_00340, 00353, 00370, 00371 */
static void test_monitor(void)
{
    uint8 window[4] = {0};
    E2E_SMConfigType config = {4, 2, 0, 2, 0, 2, 0, 3, 2, TRUE, FALSE};
    E2E_SMCheckStateType state = {.ProfileStatusWindow = window, .SMState = E2E_SM_DEINIT};
    TEST_ASSERT_EQUAL_UINT8(E2E_E_WRONGSTATE, E2E_SMCheck(E2E_P_OK, &config, &state));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_SMCheckInit(NULL_PTR, &config));
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_NULL, E2E_SMCheck(E2E_P_OK, NULL_PTR, &state));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheckInit(&state, &config));
    TEST_ASSERT_EQUAL_INT(E2E_SM_NODATA, state.SMState);
    TEST_ASSERT_EACH_EQUAL_UINT8(E2E_P_NOTAVAILABLE, window, 4);
    const E2E_PCheckStatusType inputs[] = {
        E2E_P_NONEWDATA,
        E2E_P_ERROR,
        E2E_P_OK,
        E2E_P_OK,
        E2E_P_OK,
        E2E_P_REPEATED,
        E2E_P_NONEWDATA,
        E2E_P_NONEWDATA,
        E2E_P_OK,
        E2E_P_OK,
        E2E_P_ERROR};
    const E2E_SMStateType expected[] = {
        E2E_SM_NODATA,
        E2E_SM_NODATA,
        E2E_SM_INIT,
        E2E_SM_INIT,
        E2E_SM_VALID,
        E2E_SM_VALID,
        E2E_SM_VALID,
        E2E_SM_INVALID,
        E2E_SM_INVALID,
        E2E_SM_VALID,
        E2E_SM_INVALID};
    for (unsigned int i = 0; i < sizeof(inputs) / sizeof(inputs[0]); i++) {
        TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheck(inputs[i], &config, &state));
        TEST_ASSERT_EQUAL_INT(expected[i], state.SMState);
    }
    config.transitToInvalidExtended = TRUE;
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheckInit(&state, &config));
    for (unsigned int i = 0; i < 3; i++) {
        TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheck(E2E_P_NONEWDATA, &config, &state));
    }
    TEST_ASSERT_EQUAL_INT(E2E_SM_INVALID, state.SMState);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheckInit(&state, &config));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheck(E2E_P_OK, &config, &state));
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheck(E2E_P_REPEATED, &config, &state));
    TEST_ASSERT_EQUAL_INT(E2E_SM_INIT, state.SMState);
    TEST_ASSERT_EQUAL_UINT8(E_OK, E2E_SMCheck(E2E_P_REPEATED, &config, &state));
    TEST_ASSERT_EQUAL_INT(E2E_SM_INVALID, state.SMState);
    config.WindowSizeValid = 0u;
    TEST_ASSERT_EQUAL_UINT8(E2E_E_INPUTERR_WRONG, E2E_SMCheckInit(&state, &config));
}
int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_version);
    RUN_TEST(test_p01);
    RUN_TEST(test_p02);
    RUN_TEST(test_p05);
    RUN_TEST(test_mapping);
    RUN_TEST(test_monitor);
    return UNITY_END();
}
