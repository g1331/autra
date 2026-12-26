#include "Rte_Observe.h"

#ifdef Rte_Receive_Value_Value
#define Observe_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
/* Test observer records every dispatch before the owner polls either queue. */
static uint32 arrivals        Observe_SEC_VAR_CLEARED_UNSPECIFIED;
static Rte_Instance notified  Observe_SEC_VAR_CLEARED_UNSPECIFIED;
static uint32 observed_result Observe_SEC_VAR_CLEARED_UNSPECIFIED;
#define Observe_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
#define Observe_START_SEC_CODE
#include "Observe_MemMap.h"
uint32 QueueTest_Result(void);
uint32
QueueTest_Result(void)
{
    return observed_result;
}

Observe_SEC_CODE void
Observe_Arrival(Rte_Instance self)
{
    ++arrivals;
    notified = self;
}

Observe_SEC_CODE void
Observe_Periodic(Rte_Instance self)
{
    uint32               value       = 999u;
    uint32               local       = 0u;
    uint32               output      = 777u;
    uint32               state       = 7u;
    const Std_ReturnType call_status = Rte_Call_ResultService_Transform(self, 11u, &output, &state);
    const Std_ReturnType read        = Rte_Receive_Result_Value(self, &local);
    const Std_ReturnType first       = Rte_Receive_Value_Value(self, &value);
    uint32               second      = 0u;
    const Std_ReturnType next        = Rte_Receive_Value_Value(self, &second);
    const boolean connected = (arrivals == 2u) && (notified == self) && (first == RTE_E_LOST_DATA) && (value == 11u) &&
        (next == RTE_E_OK) && (second == 22u);
    arrivals               = 0u;
    const boolean isolated = (first == RTE_E_UNCONNECTED) && (value == 999u) && (next == RTE_E_UNCONNECTED) &&
        (second == 0u) && (local == 0u);
    if ((read == RTE_E_OK) && connected && (call_status == RTE_E_OK) && (state == 18u) && (output == 112233u) &&
        (local == output))
    {
        observed_result = 40u;
    }
    else if (
        isolated && (read == RTE_E_UNCONNECTED) && (call_status == RTE_E_UNCONNECTED) && (state == 7u) &&
        (output == 777u))
    {
        observed_result += 2u;
    }
    else
    {
        observed_result = 0u;
    }
}
#define Observe_STOP_SEC_CODE
#include "Observe_MemMap.h"
#else
#define Observe_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
static uint32 observed_result Observe_SEC_VAR_CLEARED_UNSPECIFIED;
#define Observe_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Observe_MemMap.h"
#define Observe_START_SEC_CODE
#include "Observe_MemMap.h"
uint32                        QueueTest_Result(void);
uint32
QueueTest_Result(void)
{
    return observed_result;
}

Observe_SEC_CODE void
Observe_Periodic(Rte_Instance self)
{
    uint32               value       = 999u;
    uint32               local       = 0u;
    uint32               output      = 777u;
    uint32               state       = 7u;
    const Std_ReturnType call_status = Rte_Call_ResultService_Transform(self, 11u, &output, &state);
    const Std_ReturnType read        = Rte_Read_Result_Value(self, &local);
    const Std_ReturnType first       = Rte_Read_Value_Value(self, &value);
    const boolean        connected   = (first == RTE_E_OK) && (value == 33u);
    const boolean        isolated    = (first == RTE_E_UNCONNECTED) && (value == 9u) && (local == 11u);
    if ((read == RTE_E_OK) && connected && (call_status == RTE_E_OK) && (state == 18u) && (output == 112233u) &&
        (local == output))
    {
        observed_result = 40u;
    }
    else if (
        isolated && (read == RTE_E_UNCONNECTED) && (call_status == RTE_E_UNCONNECTED) && (state == 7u) &&
        (output == 777u))
    {
        observed_result += 2u;
    }
    else
    {
        observed_result = 0u;
    }
}
#define Observe_STOP_SEC_CODE
#include "Observe_MemMap.h"
#endif
