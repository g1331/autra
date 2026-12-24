/** @file Exercise Dem write admission and completion through independent NvM responses. */
#include "Dem_Cfg.h"
#include "Det.h"
#include "NvM.h"
#include "SchM_Dem.h"
#include "unity.h"

const Dem_EventConfigType     Dem_Events[DEM_EVENT_COUNT]                        = {{
    .dtc          = 0x123456u,
    .id           = 1u,
    .confirmation = 1u,
    .policy       = DEM_IMMEDIATE_AT_FIRST_OCCURRENCE,
}};
const Dem_HistoryConfigType   Dem_History[DEM_EVENT_COUNT]                       = {{0}};
const uint8                   Dem_Cycles[DEM_CYCLE_COUNT]                        = {0u};
const Dem_ConditionConfigType Dem_Conditions[DEM_CONDITION_CAPACITY]             = {{0u, TRUE}};
const uint16                  Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY] = {0u};
uint8                         Dem_NvRam[DEM_IMAGE_SIZE];
static boolean                held;
static uint8                  attempts;
static Std_ReturnType         admission;
static NvM_RequestResultType  completion;

void SchM_Enter_Dem_DEM_STATE(void)
{
    TEST_ASSERT_FALSE(held);
    held = TRUE;
}

void SchM_Exit_Dem_DEM_STATE(void)
{
    TEST_ASSERT_TRUE(held);
    held = FALSE;
}

Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    (void)module;
    (void)instance;
    (void)api;
    (void)error;
    TEST_FAIL_MESSAGE("Unexpected development error");
    return E_NOT_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    return Det_ReportError(module, instance, api, error);
}

Std_ReturnType NvM_WriteBlock(NvM_BlockIdType id, const void *data)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(DEM_NVM_BLOCK_ID, id);
    TEST_ASSERT_NOT_NULL(data);
    ++attempts;
    return admission;
}

Std_ReturnType NvM_GetErrorStatus(NvM_BlockIdType id, NvM_RequestResultType *result)
{
    TEST_ASSERT_FALSE(held);
    TEST_ASSERT_EQUAL_UINT(DEM_NVM_BLOCK_ID, id);
    *result = completion;
    return E_OK;
}

Std_ReturnType Dem_CommitNvStore(void)
{
    TEST_ASSERT_FALSE(held);
    return E_OK;
}

void setUp(void)
{
    attempts   = 0u;
    admission  = E_OK;
    completion = NVM_REQ_OK;
    Dem_PreInit();
    Dem_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SelectDTC(0u, 0x123456u, 1u, 1u));
}

void tearDown(void)
{
    TEST_ASSERT_FALSE(held);
}

/* Verifies: SWS_Dem_00579 */
static void rejected_submission_is_consumed_once(void)
{
    admission = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PASSED));
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, attempts);
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(0u));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(DEM_CLEAR_MEMORY_ERROR, Dem_ClearDTC(0u));
    TEST_ASSERT_EQUAL_UINT(2u, attempts);
}

static void failed_online_completion_does_not_complete_a_new_clear(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED));
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(0u));
    completion = NVM_REQ_NOT_OK;
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(DEM_PENDING, Dem_ClearDTC(0u));
    completion = NVM_REQ_OK;
    Dem_MainFunction();
    Dem_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, Dem_ClearDTC(0u));
    TEST_ASSERT_EQUAL_UINT(2u, attempts);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(rejected_submission_is_consumed_once);
    RUN_TEST(failed_online_completion_does_not_complete_a_new_clear);
    return UNITY_END();
}
