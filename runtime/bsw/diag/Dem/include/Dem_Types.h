/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dem_Types.h
 *  @module    Dem  (BSW / Diagnostic)
 *  @brief     Diagnostic event monitor and DTC types for the selected Dem
 *             profile.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DEM_TYPES_H
#define DEM_TYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dem_Version.h"
#include "Std_Types.h"
#include "Rte_Type.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Dem_Types.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Dem_Types.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Dem_Types.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dem_Types.h -> Rte_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem_Types.h -> Rte_Type.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define DEM_FIRST_FAILED_DTC           1u        /**< Earliest failure in primary memory. */
#define DEM_MOST_RECENT_FAILED_DTC     2u        /**< Latest failure in primary memory. */
#define DEM_FIRST_DET_CONFIRMED_DTC    3u        /**< Earliest confirmation. */
#define DEM_MOST_REC_DET_CONFIRMED_DTC 4u        /**< Latest confirmation. */
#define DEM_EVENT_STATUS_PASSED        0u        /**< Qualified passed result. */
#define DEM_EVENT_STATUS_FAILED        1u        /**< Qualified failed result. */
#define DEM_EVENT_STATUS_PREPASSED     2u        /**< Provisional passed result. */
#define DEM_EVENT_STATUS_PREFAILED     3u        /**< Provisional failed result. */
#define DEM_CYCLE_STATE_START          0u        /**< Start the operation cycle. */
#define DEM_CYCLE_STATE_END            1u        /**< End the operation cycle. */
#define DEM_UDS_STATUS_TF              0x01u     /**< Current test failed. */
#define DEM_UDS_STATUS_TFTOC           0x02u     /**< Test failed this operation cycle. */
#define DEM_UDS_STATUS_PDTC            0x04u     /**< Pending DTC. */
#define DEM_UDS_STATUS_CDTC            0x08u     /**< Confirmed DTC. */
#define DEM_UDS_STATUS_TNCSLC          0x10u     /**< Test not completed since last clear. */
#define DEM_UDS_STATUS_TFSLC           0x20u     /**< Test failed since last clear. */
#define DEM_UDS_STATUS_TNCTOC          0x40u     /**< Test not completed this operation cycle. */
#define DEM_DTC_TRANSLATION_ISO14229_1 1u        /**< ISO 14229-1 translation. */
#define DEM_DTC_FORMAT_UDS             1u        /**< Three-byte UDS DTC. */
#define DEM_DTC_ORIGIN_PRIMARY_MEMORY  1u        /**< Primary diagnostic event memory. */
#define DEM_DTC_GROUP_ALL_DTCS         0xFFFFFFu /**< All configured UDS DTCs. */
#define DEM_PENDING                    4u        /**< Call the asynchronous operation again. */
#define DEM_CLEAR_MEMORY_ERROR         6u        /**< Nonvolatile clear failed. */
#define DEM_WRONG_DTC                  8u        /**< DTC or group is unknown. */
#define DEM_WRONG_DTCORIGIN            9u        /**< DTC origin is unsupported. */
#define DEM_NO_SUCH_ELEMENT            48u       /**< Filter enumeration is exhausted. */
#define DEM_BUFFER_TOO_SMALL           21u       /**< Caller capacity is insufficient. */
#define DEM_BUSY                       22u       /**< A selection-dependent operation is in progress. */

#define DEM_MONITOR_STATUS_TF      1u  /**< Test failed. */
#define DEM_MONITOR_STATUS_TNCTOC  2u  /**< Test not completed in this cycle. */
#define DEM_DEBOUNCE_STATUS_FREEZE 0u  /**< Keep the debounce count. */
#define DEM_DEBOUNCE_STATUS_RESET  1u  /**< Reset the debounce count. */
#define DEM_TEMPORARILY_DEFECTIVE  1u  /**< Positive intermediate FDC. */
#define DEM_FINALLY_DEFECTIVE      2u  /**< Failed limit reached. */
#define DEM_TEMPORARILY_HEALED     4u  /**< Negative intermediate FDC. */
#define DEM_TEST_COMPLETE          8u  /**< Either limit reached. */
#define DEM_DTR_UPDATE             16u /**< Complete test with conditions fulfilled. */
#define DEM_INIT_MONITOR_CLEAR     1u  /**< Event cleared. */
#define DEM_INIT_MONITOR_RESTART   2u  /**< Cycle restarted. */
#define DEM_INIT_MONITOR_REENABLED 3u  /**< Reporting enabled again. */
#define DEM_E_NO_DTC_AVAILABLE     10u /**< No DTC in this format. */
#define DEM_E_NO_FDC_AVAILABLE     14u /**< No monitor-provided counter. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Pre-compile configuration selector. */
typedef uint8 Dem_ConfigType;

#endif
