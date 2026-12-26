#include "Rte_Process.h"
#include "Os.h"

#ifdef Rte_Receive_Value_Value
#define Process_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Process_MemMap.h"
static uint32 sequence       Process_SEC_VAR_CLEARED_UNSPECIFIED;
static Rte_Instance prepared Process_SEC_VAR_CLEARED_UNSPECIFIED;
#define Process_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Process_MemMap.h"

#define Process_START_SEC_CODE
#include "Process_MemMap.h"
Process_SEC_CODE void
Process_Prepare(Rte_Instance self)
{
    prepared = self;
}
Process_SEC_CODE void
Process_Consume(Rte_Instance self)
{
    uint32 value = 0u;
    if ((prepared == self) && (Rte_Receive_Value_Value(self, &value) == RTE_E_OK))
    {
        sequence = (sequence * 100u) + value;
    }
    prepared = NULL_PTR;
}
Process_SEC_CODE void
Process_Periodic(Rte_Instance self)
{
    (void)Rte_Send_Result_Value(self, sequence);
}

Process_SEC_CODE void
Process_Transform(Rte_Instance self, uint32 Input, uint32 *Output, uint32 *State)
{
    TaskType task = INVALID_TASK;
    *Output       = ((GetTaskID(&task) == E_OK) && (task == OS_TASK_ID_Server) && (self != NULL_PTR)) ? sequence : 0u;
    sequence      = 0u;
    *State += Input;
}
#define Process_STOP_SEC_CODE
#include "Process_MemMap.h"
#else
#define Process_START_SEC_CODE
#include "Process_MemMap.h"
Process_SEC_CODE void
Process_Periodic(Rte_Instance self)
{
    uint32 input = 0u;
    if (Rte_Read_Value_Value(self, &input) == RTE_E_OK)
    {
        (void)Rte_Write_Result_Value(self, 112200u + input);
    }
    else
    {
        (void)Rte_Write_Result_Value(self, 55u);
    }
}

Process_SEC_CODE void
Process_Transform(Rte_Instance self, uint32 Input, uint32 *Output, uint32 *State)
{
    uint32 input = 0u;
    *Output      = (Rte_Read_Value_Value(self, &input) == RTE_E_OK) ? 112200u + input : 0u;
    *State += Input;
}
#define Process_STOP_SEC_CODE
#include "Process_MemMap.h"
#endif
