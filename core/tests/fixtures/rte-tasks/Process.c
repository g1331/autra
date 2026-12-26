#include "Rte_Process.h"
#include "Os.h"

#define Process_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Process_MemMap.h"
static uint32 starts   Process_SEC_VAR_CLEARED_UNSPECIFIED;
static uint32 sequence Process_SEC_VAR_CLEARED_UNSPECIFIED;
static boolean ready   Process_SEC_VAR_CLEARED_UNSPECIFIED;
#define Process_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Process_MemMap.h"
#ifdef OS_TASK_ID_Pulse
#define Process_START_SEC_CODE
#include "Process_MemMap.h"
Process_SEC_CODE void
Process_Pulse(void)
{
    ++starts;
}
#define Process_STOP_SEC_CODE
#include "Process_MemMap.h"
#endif
#define Process_START_SEC_CODE
#include "Process_MemMap.h"
Process_SEC_CODE void
Process_Prepare(void)
{
    ++starts;
    ready = TRUE;
}
Process_SEC_CODE void
Process_Consume(void)
{
    TaskType             task    = INVALID_TASK;
    uint32               value   = 0u;
    const Std_ReturnType status  = Rte_Receive_Value_Value(&value);
    const StatusType     context = GetTaskID(&task);
    if ((status == RTE_E_OK) && (context == E_OK) && (task == OS_TASK_ID_Receiver) && ready)
    {
        sequence = (sequence * 100u) + value;
    }
    ready = FALSE;
}
Process_SEC_CODE void
Process_Periodic(void)
{
    (void)Rte_Write_Result_Value(sequence);
}
Process_SEC_CODE void
Process_Transform(uint32 Input, uint32 *Output, uint32 *State)
{
    TaskType         task    = INVALID_TASK;
    const StatusType context = GetTaskID(&task);
    *Output = ((context == E_OK) && (task == OS_TASK_ID_Server) && (starts == 4u) && !ready) ? sequence : 0u;
    *State += Input;
    starts   = 0u;
    sequence = 0u;
}
#define Process_STOP_SEC_CODE
#include "Process_MemMap.h"
