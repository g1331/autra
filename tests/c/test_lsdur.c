/** @file Public LSduR state and version contracts. */
#include "LSduR.h"
#include "CanIf.h"
#include "LSduR_CanTp.h"
#include "LSduR_PduR.h"
#include "SchM_LSduR.h"
#include "unity.h"

static boolean area_held;

void SchM_Enter_LSduR_LSDUR_STATE(void)
{
    TEST_ASSERT_FALSE(area_held);
    area_held = TRUE;
}

void SchM_Exit_LSduR_LSDUR_STATE(void)
{
    TEST_ASSERT_TRUE(area_held);
    area_held = FALSE;
}

Std_ReturnType CanIf_Transmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    TEST_FAIL_MESSAGE("Empty LSduR routes must not reach CanIf");
    return E_NOT_OK;
}

void setUp(void)
{
}
void tearDown(void)
{
    TEST_ASSERT_FALSE(area_held);
}

static void test_CP_SWS_LSduR_91005_state_type(void)
{
    const LSduR_StateType initial = LSDUR_UNINIT;
    const LSduR_StateType online  = LSDUR_ONLINE;

    TEST_ASSERT_NOT_EQUAL(initial, online);
}

static void test_CP_SWS_LSduR_00003_public_header_versions(void)
{
    TEST_ASSERT_EQUAL_UINT(4u, LSDUR_AR_RELEASE_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(10u, LSDUR_AR_RELEASE_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(0u, LSDUR_AR_RELEASE_REVISION_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MAJOR_VERSION, LSDUR_SW_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MINOR_VERSION, LSDUR_SW_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_PATCH_VERSION, LSDUR_SW_PATCH_VERSION);
}

/* Verifies: CP_SWS_LSduR_91017 */
static void test_CP_SWS_LSduR_00026_only_first_configuration_is_published(void)
{
    static const LSduR_PBConfigType first    = {.id = 3u};
    static const LSduR_PBConfigType second   = {.id = 7u};
    const PduIdType                 unmapped = 0u;
    const PduLengthType             length   = 1u;
    uint8                           data[]   = {0x5Au};
    const PduInfoType               pdu      = {.SduDataPtr = data, .SduLength = length};

    TEST_ASSERT_EQUAL_UINT(0u, LSduR_GetConfigurationId());
    LSduR_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(0u, LSduR_GetConfigurationId());

    LSduR_Init(&first);
    TEST_ASSERT_EQUAL_UINT(first.id, LSduR_GetConfigurationId());
    LSduR_Init(&second);
    TEST_ASSERT_EQUAL_UINT(first.id, LSduR_GetConfigurationId());
    const Std_ReturnType pdu_result = LSduR_PduRTransmit(unmapped, &pdu);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, pdu_result);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_CanTpTransmit(unmapped, &pdu));
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_CP_SWS_LSduR_91005_state_type);
    RUN_TEST(test_CP_SWS_LSduR_00003_public_header_versions);
    RUN_TEST(test_CP_SWS_LSduR_00026_only_first_configuration_is_published);
    return UNITY_END();
}
