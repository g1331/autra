#include "Rte_Ingress.h"
#ifdef ECU_TARGET_TESTS
#include "Ecu_Target.h"
#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
static uint32                    test_counts[10] Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
static uint8 test_next_actor     Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
static boolean test_observe_call Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void PipelineTest_Record(uint8 actor);
Ingress_SEC_CODE void PipelineTest_CallContext(boolean entered);
Ingress_SEC_CODE void PipelineTest_Result(uint32 value, uint32 state, uint32 local, Std_ReturnType status);
Ingress_SEC_CODE void PipelineTest_Copy(uint32 result[10]);
Ingress_SEC_CODE void
PipelineTest_Record(uint8 actor)
{
    if ((actor >= 4u) || (Ecu_TargetIsOwner() == 0))
    {
        ++test_counts[5];
    }
    else
    {
        ++test_counts[actor];
        if (test_next_actor != actor)
        {
            ++test_counts[4];
        }
        test_next_actor = (uint8)((actor + 1u) % 4u);
        if ((actor == 3u) && (test_observe_call == FALSE))
        {
            ++test_counts[5];
        }
    }
}
Ingress_SEC_CODE void
PipelineTest_CallContext(boolean entered)
{
    test_observe_call = entered;
}
Ingress_SEC_CODE void
PipelineTest_Result(uint32 value, uint32 state, uint32 local, Std_ReturnType status)
{
    test_counts[6] = value;
    test_counts[7] = state;
    test_counts[8] = local;
    test_counts[9] = status;
}
Ingress_SEC_CODE void
PipelineTest_Copy(uint32 result[10])
{
    uint8 index;
    for (index = 0u; index < 10u; ++index)
    {
        result[index] = test_counts[index];
    }
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
static inline void
Ingress_RecordActor(void)
{
    PipelineTest_Record(0u);
}
#else
static inline void
Ingress_RecordActor(void)
{
}
#endif
#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
static uint32 ingress_committed Ingress_SEC_VAR_CLEARED_UNSPECIFIED;
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    (void)Ingress_RecordActor();
    uint32               value  = ingress_committed;
    const Std_ReturnType status = Rte_Read_RxValue_Value(&value);
    if ((status == E_OK) || (status == RTE_E_MAX_AGE_EXCEEDED))
    {
        ingress_committed = value;
        (void)Rte_Write_TxValue_Value(value);
        (void)Rte_Write_Value_Value(value);
    }
}
/* MR12 RULE 8.7 VIOLATION: the no-diagnostic delivery retains the provided application runnable. */
Ingress_SEC_CODE Std_ReturnType
Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    Data[0] = (uint8)(ingress_committed >> 24u);
    Data[1] = (uint8)(ingress_committed >> 16u);
    Data[2] = (uint8)(ingress_committed >> 8u);
    Data[3] = (uint8)ingress_committed;
    return E_OK;
}

#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
