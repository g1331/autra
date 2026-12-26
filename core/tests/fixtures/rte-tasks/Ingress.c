#include "Rte_Ingress.h"

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
uint32 QueueTest_Result(void);

Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    Std_ReturnType (*const send)(uint32) = Rte_Send_Value_Value;
    uint32         result                = QueueTest_Result();
    Std_ReturnType first                 = send(11u);
    Std_ReturnType second                = send(22u);
    Std_ReturnType third                 = send(33u);
    if ((first != RTE_E_OK) || (second != RTE_E_OK) || (third != RTE_E_LIMIT))
    {
        result = 0u;
    }
    (void)Rte_Write_TxValue_Value(result);
}

Ingress_SEC_CODE Std_ReturnType
Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    Data[0] = 0u;
    Data[1] = 0u;
    Data[2] = 0u;
    Data[3] = 0u;
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
