/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_SchM_Areas.c
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Complete 34/34 BSW and MCAL SchM exclusive-area entry/exit
 *             bindings backed by the unified Cortex-M PRIMASK critical section.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Target_CortexM_SchM.h"
#include "Target_CortexM_SchM_Areas.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"

RTE_Rte_SEC_CODE void
SchM_Enter_Adc_ADC_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_ADC_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Adc_ADC_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_ADC_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_BswM_BSWM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_BSWM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_BswM_BSWM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_BSWM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Can_CAN_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CAN_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Can_CAN_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CAN_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_CanIf_CANIF_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CANIF_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanIf_CANIF_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CANIF_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_CanNm_CANNM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CANNM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanNm_CANNM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CANNM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_CanSM_CANSM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CANSM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanSM_CANSM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CANSM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_CanTp_CANTP_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CANTP_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanTp_CANTP_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CANTP_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_CanTrcv_CANTRCV_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_CANTRCV_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanTrcv_CANTRCV_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_CANTRCV_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Com_COM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_COM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Com_COM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_COM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_ComM_COMM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_COMM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_ComM_COMM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_COMM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Dcm_DCM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_DCM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Dcm_DCM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_DCM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Dem_DEM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_DEM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Dem_DEM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_DEM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Det_DET_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_DET_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Det_DET_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_DET_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Dio_DIO_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_DIO_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Dio_DIO_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_DIO_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_EcuM_ECUM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_ECUM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_EcuM_ECUM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_ECUM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Fee_FEE_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_FEE_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Fee_FEE_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_FEE_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_FiM_FIM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_FIM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_FiM_FIM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_FIM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Fls_FLS_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_FLS_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Fls_FLS_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_FLS_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Gpt_GPT_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_GPT_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Gpt_GPT_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_GPT_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_IoHwAb_IOHWAB_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_IOHWAB_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_IoHwAb_IOHWAB_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_IOHWAB_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Lin_LIN_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_LIN_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Lin_LIN_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_LIN_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_LinIf_LINIF_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_LINIF_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_LinIf_LINIF_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_LINIF_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_LinSM_LINSM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_LINSM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_LinSM_LINSM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_LINSM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_LINTRCV_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_LINTRCV_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_LSduR_LSDUR_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_LSDUR_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_LSduR_LSDUR_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_LSDUR_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_MemAcc_MEMACC_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_MEMACC_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_MemAcc_MEMACC_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_MEMACC_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Nm_NM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_NM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Nm_NM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_NM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_NvM_NVM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_NVM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_NvM_NVM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_NVM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_OsekNm_OSEKNM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_OSEKNM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_OsekNm_OSEKNM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_OSEKNM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_PduR_PDUR_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_PDUR_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_PduR_PDUR_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_PDUR_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Pwm_PWM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_PWM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Pwm_PWM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_PWM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Wdg_WDG_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_WDG_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Wdg_WDG_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_WDG_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_WdgM_WDGM_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_WDGM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_WdgM_WDGM_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_WDGM_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_Xcp_XCP_STATE(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_XCP_STATE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Xcp_XCP_STATE(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_XCP_STATE);
}

#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
