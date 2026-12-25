/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_SchM.h
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Unified PRIMASK save/restore nested critical-section port shared
 *             by all SchM exclusive areas and OS SuspendAllInterrupts.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef TARGET_CORTEXM_SCHM_H
#define TARGET_CORTEXM_SCHM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Platform_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Target_CortexM_SchM.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Target_CortexM_SchM.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Target_CortexM_SchM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Target_CortexM_SchM.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Target_CortexM_SchM.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define TARGET_CORTEXM_SCHM_MAX_DEPTH      32u   /**< Maximum tracked nesting depth across SchM and SuspendAll. */
#define TARGET_CORTEXM_AREA_COUNT          34u   /**< Total number of BSW/MCAL exclusive areas provided by this port. */
#define TARGET_CORTEXM_AREA_OS_SUSPEND_ALL 0xFEu /**< Sentinel area token representing OS SuspendAllInterrupts. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Distinct exclusive-area identifiers covering all 34 BSW/MCAL areas plus OS SuspendAll. */
typedef enum
{
    TARGET_CORTEXM_AREA_NONE          = 0u,  /**< Unused / invalid area token. */
    TARGET_CORTEXM_AREA_ADC_STATE     = 1u,  /**< Adc_ADC_STATE exclusive area. */
    TARGET_CORTEXM_AREA_BSWM_STATE    = 2u,  /**< BswM_BSWM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CAN_STATE     = 3u,  /**< Can_CAN_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CANIF_STATE   = 4u,  /**< CanIf_CANIF_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CANNM_STATE   = 5u,  /**< CanNm_CANNM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CANSM_STATE   = 6u,  /**< CanSM_CANSM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CANTP_STATE   = 7u,  /**< CanTp_CANTP_STATE exclusive area. */
    TARGET_CORTEXM_AREA_CANTRCV_STATE = 8u,  /**< CanTrcv_CANTRCV_STATE exclusive area. */
    TARGET_CORTEXM_AREA_COM_STATE     = 9u,  /**< Com_COM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_COMM_STATE    = 10u, /**< ComM_COMM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_DCM_STATE     = 11u, /**< Dcm_DCM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_DEM_STATE     = 12u, /**< Dem_DEM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_DET_STATE     = 13u, /**< Det_DET_STATE exclusive area. */
    TARGET_CORTEXM_AREA_DIO_STATE     = 14u, /**< Dio_DIO_STATE exclusive area. */
    TARGET_CORTEXM_AREA_ECUM_STATE    = 15u, /**< EcuM_ECUM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_FEE_STATE     = 16u, /**< Fee_FEE_STATE exclusive area. */
    TARGET_CORTEXM_AREA_FIM_STATE     = 17u, /**< FiM_FIM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_FLS_STATE     = 18u, /**< Fls_FLS_STATE exclusive area. */
    TARGET_CORTEXM_AREA_GPT_STATE     = 19u, /**< Gpt_GPT_STATE exclusive area. */
    TARGET_CORTEXM_AREA_IOHWAB_STATE  = 20u, /**< IoHwAb_IOHWAB_STATE exclusive area. */
    TARGET_CORTEXM_AREA_LIN_STATE     = 21u, /**< Lin_LIN_STATE exclusive area. */
    TARGET_CORTEXM_AREA_LINIF_STATE   = 22u, /**< LinIf_LINIF_STATE exclusive area. */
    TARGET_CORTEXM_AREA_LINSM_STATE   = 23u, /**< LinSM_LINSM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_LINTRCV_STATE = 24u, /**< LinTrcv_LINTRCV_STATE exclusive area. */
    TARGET_CORTEXM_AREA_LSDUR_STATE   = 25u, /**< LSduR_LSDUR_STATE exclusive area. */
    TARGET_CORTEXM_AREA_MEMACC_STATE  = 26u, /**< MemAcc_MEMACC_STATE exclusive area. */
    TARGET_CORTEXM_AREA_NM_STATE      = 27u, /**< Nm_NM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_NVM_STATE     = 28u, /**< NvM_NVM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_PDUR_STATE    = 29u, /**< PduR_PDUR_STATE exclusive area. */
    TARGET_CORTEXM_AREA_PWM_STATE     = 30u, /**< Pwm_PWM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_WDG_STATE     = 31u, /**< Wdg_WDG_STATE exclusive area. */
    TARGET_CORTEXM_AREA_WDGM_STATE    = 32u, /**< WdgM_WDGM_STATE exclusive area. */
    TARGET_CORTEXM_AREA_XCP_STATE     = 33u, /**< Xcp_XCP_STATE exclusive area. */
    TARGET_CORTEXM_AREA_OSEKNM_STATE  = 34u  /**< OsekNm_OSEKNM_STATE exclusive area. */
} TargetCortexM_SchMAreaIdType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

/** Reset all unified SchM/SuspendAll nesting state and diagnostic counters.
 * @par Return
 * None.
 * Preconditions: Called during startup initialization or test teardown with no concurrent
 * ISR modifying the unified lock state.
 * Context: Startup code or test harness; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-reentrant.
 * Ownership: resets internal static lock state owned by this port.
 */
OS_MEMMAP void TargetCortexM_SchMInit(void);

/** Enter the unified PRIMASK critical section for a BSW/MCAL exclusive area or OS SuspendAll.
 * @param[in] area_id Exclusive-area identifier or TARGET_CORTEXM_AREA_OS_SUSPEND_ALL.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged state; nesting depth below TARGET_CORTEXM_SCHM_MAX_DEPTH
 * (exceeding the limit latches overflow fail-safe without memory corruption or unmasking).
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; masks Cat1 and Cat2 interrupts via PRIMASK before
 * mutating shared state, saving the outer PRIMASK on depth 0 -> 1 transition.
 * Ownership: caller must pair every Enter with a matching Exit of the same area_id.
 */
OS_MEMMAP void TargetCortexM_SchMEnterArea(uint8 area_id);

/** Exit the unified PRIMASK critical section and restore outer PRIMASK on outermost exit.
 * @param[in] area_id Exclusive-area identifier or TARGET_CORTEXM_AREA_OS_SUSPEND_ALL.
 * @par Return
 * None.
 * Preconditions: Matching TargetCortexM_SchMEnterArea(area_id) is active; unmatched or
 * out-of-order exits are handled fail-safely without underflow or premature unmasking.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; restores saved outer PRIMASK only when depth
 * returns to 0 and no overflow has latched.
 * Ownership: releases caller's ownership of area_id.
 */
OS_MEMMAP void TargetCortexM_SchMExitArea(uint8 area_id);

/** Return the current unified SchM/SuspendAll nesting depth.
 * @return Current active nesting depth in [0, TARGET_CORTEXM_SCHM_MAX_DEPTH].
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic single-word read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_SchMGetDepth(void);

/** Return the maximum observed unified SchM/SuspendAll nesting depth since init.
 * @return Peak nesting depth recorded since startup or TargetCortexM_SchMInit.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic single-word read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_SchMGetPeakDepth(void);

/** Return the count of unmatched or spurious Exit calls observed since init.
 * @return Saturating counter of unmatched Exit attempts.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic single-word read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_SchMGetUnmatchedExits(void);

/** Return the count of non-LIFO (out-of-order) Exit calls observed since init.
 * @return Saturating counter of out-of-order Exit events that stayed masked until outermost exit.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic single-word read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_SchMGetOrderViolations(void);

/** Return the count of Enter attempts rejected after reaching TARGET_CORTEXM_SCHM_MAX_DEPTH.
 * @return Saturating counter of depth-overflow events.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic single-word read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_SchMGetOverflowCount(void);

/** Query whether a depth overflow has latched fail-safe interrupt masking.
 * @return TRUE if an overflow latched and interrupts remain held masked; FALSE otherwise.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic read.
 * Ownership: none.
 */
OS_MEMMAP boolean TargetCortexM_SchMIsOverflowLatched(void);

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#endif
