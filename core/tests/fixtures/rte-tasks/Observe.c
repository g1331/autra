#include "Rte_Observe.h"

#define Observe_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
static uint32 queue_outcome Observe_SEC_VAR_CLEARED_UNSPECIFIED;
#define Observe_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
#define Observe_START_SEC_CODE
#include "Observe_MemMap.h"
uint32 QueueTest_Result(void);
uint32
QueueTest_Result(void)
{
    return queue_outcome;
}
Observe_SEC_CODE void
Observe_Periodic(void)
{
    Std_ReturnType (*const receive)(uint32 *) = Rte_Receive_Value_Value;
    uint32               a                    = 0u;
    uint32               b                    = 0u;
    uint32               untouched            = 999u;
    uint32               output               = 0u;
    uint32               state                = 7u;
    uint32               local                = 0u;
    const Std_ReturnType lost                 = receive(&a);
    const Std_ReturnType ok                   = receive(&b);
    const Std_ReturnType empty                = receive(&untouched);
    const Std_ReturnType read                 = Rte_Read_Result_Value(&local);
    const Std_ReturnType call_status          = Rte_Call_ResultService_Transform(a, &output, &state);
    queue_outcome                             = 0u;
    if ((lost == RTE_E_LOST_DATA) && (a == 11u) && (ok == RTE_E_OK) && (b == 22u) && (empty == RTE_E_NO_DATA) &&
        (untouched == 999u) && (call_status == RTE_E_OK) && (state == 18u) && (output == 112233u) &&
        (read == RTE_E_OK) && (local == output))
    {
        queue_outcome = 42u;
    }
}
#define Observe_STOP_SEC_CODE
#include "Observe_MemMap.h"
