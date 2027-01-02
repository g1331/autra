#include "BswM_ComM.h"
#include "BswM_Nm.h"
#include "BswM_Dcm.h"
#include "BswM_LinSM.h"
#include "CanNm.h"
#include "Com.h"
#include "Nm.h"
#include "OsekNm.h"
#include "SchM_BswM.h"
#include "unity.h"
#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#endif

static boolean        locked;
static boolean        restart;
static boolean        cancel_tx;
static boolean        nested;
static Std_ReturnType nm_result;
static char           trace[32];
static uint8          count;

void
SchM_Enter_BswM_BSWM_STATE(void)
{
    TEST_ASSERT_FALSE(locked);
    locked = TRUE;
}

void
SchM_Exit_BswM_BSWM_STATE(void)
{
    TEST_ASSERT_TRUE(locked);
    locked = FALSE;
}

static void
record(char event)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_LESS_THAN(sizeof(trace) - 1u, count);
    trace[count++] = event;
    trace[count]   = '\0';
}

static Std_ReturnType
action(NetworkHandleType network, ComM_ModeType mode)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    TEST_ASSERT_EQUAL_UINT8(COMM_FULL_COMMUNICATION, mode);
    record('[');
    BswM_Dcm_CommunicationMode_CurrentState(network, 1u);
    BswM_Dcm_CommunicationMode_CurrentState(network, 7u);
    record(']');
    return E_OK;
}

static void
failed(NetworkHandleType network)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    record('!');
}

static const NetworkHandleType channels[] = {7u};
static const BswM_ConfigType   config     = {channels, 1u, action, failed};

void
Com_IpduGroupStop(Com_IpduGroupIdType group)
{
    record(group == 1u ? 'T' : 'R');
    if (nested)
    {
        nested = FALSE;
        BswM_Dcm_CommunicationMode_CurrentState(7u, 4u);
        BswM_Dcm_CommunicationMode_CurrentState(7u, 6u);
    }
    if (cancel_tx)
    {
        BswM_Deinit();
    }
}

void
Com_IpduGroupStart(Com_IpduGroupIdType group, boolean initialize)
{
    TEST_ASSERT_FALSE(initialize);
    record(group == 1u ? 't' : 'r');
}

void
Com_EnableReceptionDM(Com_IpduGroupIdType group)
{
    TEST_ASSERT_EQUAL_UINT8(0u, group);
    record('d');
}

boolean
OsekNm_HasChannel(NetworkHandleType network)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    return FALSE;
}

void
OsekNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    (void)network;
    (void)disabled;
    TEST_FAIL_MESSAGE("unexpected OsekNm channel");
}

void
CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    record(disabled ? 'N' : 'n');
}

#if defined(_WIN32)
static DWORD WINAPI
reset_during_nm(LPVOID arg)
#else
static void *
reset_during_nm(void *arg)
#endif
{
    (void)arg;
    BswM_Deinit();
    BswM_Init(&config);
    return 0;
}

Std_ReturnType
Nm_DisableCommunication(NetworkHandleType network)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    record('D');
    if (restart)
    {
        /* The dispatcher is inside Nm, outside BSWM_STATE. Join before returning
         * to force a reset before the old result can be committed or reported. */
#if defined(_WIN32)
        HANDLE thread = CreateThread(NULL, 0u, reset_during_nm, NULL, 0u, NULL);
        TEST_ASSERT_NOT_NULL(thread);
        TEST_ASSERT_EQUAL_UINT32(WAIT_OBJECT_0, WaitForSingleObject(thread, INFINITE));
        TEST_ASSERT_TRUE(CloseHandle(thread));
#else
        pthread_t thread;
        TEST_ASSERT_EQUAL_INT(0, pthread_create(&thread, NULL, reset_during_nm, NULL));
        TEST_ASSERT_EQUAL_INT(0, pthread_join(thread, NULL));
#endif
    }
    return nm_result;
}

Std_ReturnType
Nm_EnableCommunication(NetworkHandleType network)
{
    TEST_ASSERT_EQUAL_UINT8(7u, network);
    record('E');
    return E_OK;
}

void
setUp(void)
{
    BswM_Deinit();
    nested    = FALSE;
    count     = 0u;
    trace[0]  = '\0';
    restart   = FALSE;
    cancel_tx = FALSE;
    nm_result = E_OK;
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(locked);
}

/* Verifies: SWS_BswM_00002, 00052, 00058, 00119, 00120 */
static void
lin_ports_follow_lifetime(void)
{
    LinSM_ModeType      state    = LINSM_FULL_COM;
    LinIf_SchHandleType schedule = 9u;
    BswM_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, BswM_GetLinSMState(7u, &state));
    BswM_Init(&config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(7u, &state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_NO_COM, state);
    BswM_LinSM_CurrentState(7u, LINSM_FULL_COM);
    BswM_LinSM_CurrentSchedule(7u, 3u);
    BswM_LinSM_CurrentState(8u, LINSM_NO_COM);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(7u, &state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_FULL_COM, state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMSchedule(7u, &schedule));
    TEST_ASSERT_EQUAL_UINT8(3u, schedule);
    BswM_Deinit();
    BswM_ComM_CurrentMode(7u, COMM_FULL_COMMUNICATION);
    BswM_Dcm_CommunicationMode_CurrentState(7u, 11u);
    TEST_ASSERT_EQUAL_STRING("", trace);
    TEST_ASSERT_EQUAL_UINT8(E_NOT_OK, BswM_GetLinSMSchedule(7u, &schedule));
    BswM_Init(&config);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMState(7u, &state));
    TEST_ASSERT_EQUAL_UINT8(LINSM_NO_COM, state);
    TEST_ASSERT_EQUAL_UINT8(E_OK, BswM_GetLinSMSchedule(7u, &schedule));
    TEST_ASSERT_EQUAL_UINT8(0u, schedule);
}

/* Verifies: SWS_BswM_00047, 00048, 00069 */
static void
dcm_waits_for_comm_action(void)
{
    BswM_Init(&config);
    BswM_Dcm_CommunicationMode_CurrentState(8u, 11u);
    BswM_Dcm_CommunicationMode_CurrentState(7u, 12u);
    BswM_ComM_CurrentMode(7u, COMM_FULL_COMMUNICATION);
    TEST_ASSERT_EQUAL_STRING("[]TrdND", trace);
    BswM_Dcm_CommunicationMode_CurrentState(7u, 8u);
    TEST_ASSERT_EQUAL_STRING("[]TrdNDtrdnE", trace);
}

/* Verifies: SWS_BswM_00069, 00281 */
static void
nested_nm_indications_wait_for_combined_action(void)
{
    BswM_Init(&config);
    nested = TRUE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 11u);
    /* Both postponed inputs see mode 6. Only the first must restore NM Tx. */
    TEST_ASSERT_EQUAL_STRING("TRNDNEN", trace);
}

static void
deinit_cancels_remaining_actions(void)
{
    BswM_Init(&config);
    cancel_tx = TRUE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 11u);
    TEST_ASSERT_EQUAL_STRING("T", trace);
}

static void
restart_discards_nm_result_and_failure(void)
{
    BswM_Init(&config);
    restart = TRUE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 7u);
    nm_result = E_NOT_OK;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 7u);
    TEST_ASSERT_EQUAL_STRING("NDND", trace);
    restart = FALSE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 7u);
    TEST_ASSERT_EQUAL_STRING("NDNDND!", trace);
}

static void
restart_allows_fresh_enable_after_interrupted_disable(void)
{
    BswM_Init(&config);
    restart = TRUE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 7u);
    restart = FALSE;
    BswM_Dcm_CommunicationMode_CurrentState(7u, 4u);
    TEST_ASSERT_EQUAL_STRING("NDnE", trace);
}

/* Verifies: SWS_BswM_00235 */
static void
car_wake_up_is_per_network(void)
{
    BswM_Init(&config);
    BswM_Nm_CarWakeUpIndication(7u);
    TEST_ASSERT_FALSE(BswM_TakeCarWakeUp(8u));
    TEST_ASSERT_TRUE(BswM_TakeCarWakeUp(7u));
    TEST_ASSERT_FALSE(BswM_TakeCarWakeUp(7u));
    TEST_ASSERT_EQUAL_STRING("", trace);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(car_wake_up_is_per_network);
    RUN_TEST(lin_ports_follow_lifetime);
    RUN_TEST(dcm_waits_for_comm_action);
    RUN_TEST(nested_nm_indications_wait_for_combined_action);
    RUN_TEST(deinit_cancels_remaining_actions);
    RUN_TEST(restart_discards_nm_result_and_failure);
    RUN_TEST(restart_allows_fresh_enable_after_interrupted_disable);
    return UNITY_END();
}
