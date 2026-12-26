/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_SchM_Areas.h
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Prior prototypes for all 34 BSW/MCAL SchM exclusive-area pairs
 *             provided by the generic Cortex-M target port.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef TARGET_CORTEXM_SCHM_AREAS_H
#define TARGET_CORTEXM_SCHM_AREAS_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Target_CortexM_SchM_Areas.h -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Target_CortexM_SchM_Areas.h -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"

RTE_Rte_SEC_CODE void SchM_Enter_Adc_ADC_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Adc_ADC_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_BswM_BSWM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_BswM_BSWM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Can_CAN_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Can_CAN_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_CanIf_CANIF_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_CanIf_CANIF_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_CanNm_CANNM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_CanNm_CANNM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_CanSM_CANSM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_CanSM_CANSM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_CanTp_CANTP_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_CanTp_CANTP_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_CanTrcv_CANTRCV_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_CanTrcv_CANTRCV_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Com_COM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Com_COM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_ComM_COMM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_ComM_COMM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Dcm_DCM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Dcm_DCM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Dem_DEM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Dem_DEM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Det_DET_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Det_DET_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Dio_DIO_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Dio_DIO_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_EcuM_ECUM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_EcuM_ECUM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Fee_FEE_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Fee_FEE_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_FiM_FIM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_FiM_FIM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Fls_FLS_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Fls_FLS_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Gpt_GPT_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Gpt_GPT_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_IoHwAb_IOHWAB_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_IoHwAb_IOHWAB_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Lin_LIN_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Lin_LIN_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_LinIf_LINIF_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_LinIf_LINIF_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_LinSM_LINSM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_LinSM_LINSM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_LinTrcv_LINTRCV_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_LinTrcv_LINTRCV_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_LSduR_LSDUR_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_LSduR_LSDUR_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_MemAcc_MEMACC_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_MemAcc_MEMACC_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Nm_NM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Nm_NM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_NvM_NVM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_NvM_NVM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_OsekNm_OSEKNM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_OsekNm_OSEKNM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_PduR_PDUR_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_PduR_PDUR_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Pwm_PWM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Pwm_PWM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Wdg_WDG_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Wdg_WDG_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_WdgM_WDGM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_WdgM_WDGM_STATE(void);
RTE_Rte_SEC_CODE void SchM_Enter_Xcp_XCP_STATE(void);
RTE_Rte_SEC_CODE void SchM_Exit_Xcp_XCP_STATE(void);

#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"

#endif
