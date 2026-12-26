/** Generated-ECU application for the UDS service contract. */
#include "Dem.h"
#include "Rte_Ingress.h"

static uint8 value[4];
static uint8 secondary[2];
static uint8 routine_value[2];

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    static uint32 reported;
    uint32        command = 0u;
    (void)Rte_Read_RxValue_Value(&command);
    if ((command != reported) && (command >= 10u))
    {
        (void)Rte_Call_EnableCondition_SetEnableCondition(TRUE);
        (void)Rte_Call_DiagnosticMonitor_SetEventStatus(DEM_EVENT_STATUS_PASSED);
        (void)Rte_Call_OperationCycle_RestartOperationCycle();
        reported = command;
    }
    if ((command != reported) && (command > 0u))
    {
        (void)Rte_Call_EnableCondition_SetEnableCondition(TRUE);
        (void)Rte_Call_DiagnosticMonitor_SetEventStatus(DEM_EVENT_STATUS_FAILED);
        (void)Rte_Call_OperationCycle_RestartOperationCycle();
        (void)Rte_Call_DiagnosticMonitor_SetEventStatus(DEM_EVENT_STATUS_FAILED);
        (void)Dem_SetEventStatus(2u, DEM_EVENT_STATUS_FAILED);
        reported = command;
    }
}

Ingress_SEC_CODE Std_ReturnType
Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (uint8 byte = 0u; byte < 4u; ++byte)
    {
        Data[byte] = value[byte];
    }
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_WriteData(const Dcm_DataElement_ApplicationValueType Data, Dcm_NegativeResponseCodeType *ErrorCode)
{
    (void)ErrorCode;
    for (uint8 byte = 0u; byte < 4u; ++byte)
    {
        value[byte] = Data[byte];
    }
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_ReadDataSecondary(Dcm_DataElement_SecondaryValueType Data)
{
    Data[0] = secondary[0];
    Data[1] = secondary[1];
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_WriteDataSecondary(const Dcm_DataElement_SecondaryValueType Data, Dcm_NegativeResponseCodeType *ErrorCode)
{
    (void)ErrorCode;
    secondary[0] = Data[0];
    secondary[1] = Data[1];
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_GetSeed(Dcm_OpStatusType OpStatus, Dcm_SeedArray_LevelOneType Seed, Dcm_NegativeResponseCodeType *ErrorCode)
{
    (void)OpStatus;
    (void)ErrorCode;
    Seed[0] = 0x10u;
    Seed[1] = 0x20u;
    Seed[2] = 0x30u;
    Seed[3] = 0x40u;
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_CompareKey(
    const Dcm_KeyArray_LevelOneType Key,
    Dcm_OpStatusType                OpStatus,
    Dcm_NegativeResponseCodeType   *ErrorCode)
{
    (void)OpStatus;
    (void)ErrorCode;
    return ((Key[0] == 0xabu) && (Key[1] == 0xcdu) && (Key[2] == 0xefu) && (Key[3] == 0x01u))
        ? E_OK
        : RTE_E_SecurityAccess_LevelOne_DCM_E_COMPARE_KEY_FAILED;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_Start(
    const Dcm_StartDataIn_SampleRoutine_BytesType DataIn_Bytes,
    Dcm_OpStatusType                              OpStatus,
    Dcm_NegativeResponseCodeType                 *ErrorCode)
{
    (void)OpStatus;
    (void)ErrorCode;
    routine_value[0] = DataIn_Bytes[0];
    routine_value[1] = DataIn_Bytes[1];
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_Stop(Dcm_OpStatusType OpStatus, Dcm_NegativeResponseCodeType *ErrorCode)
{
    (void)OpStatus;
    (void)ErrorCode;
    return E_OK;
}

Ingress_SEC_CODE Std_ReturnType
Ingress_RequestResults(
    Dcm_OpStatusType                           OpStatus,
    Dcm_RequestDataOut_SampleRoutine_BytesType DataOut_Bytes,
    Dcm_NegativeResponseCodeType              *ErrorCode)
{
    (void)OpStatus;
    (void)ErrorCode;
    DataOut_Bytes[0] = routine_value[0];
    DataOut_Bytes[1] = routine_value[1];
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
