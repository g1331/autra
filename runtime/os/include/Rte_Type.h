/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Rte_Type.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Shared RTE service types for the selected OS (SWS_BSW_00147).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef RTE_TYPE_H
#define RTE_TYPE_H
#include "Rte_Version.h"
#include "Std_Types.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Rte_Type.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Rte_Type.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Rte_Type.h -> Std_Types.h: incompatible AUTOSAR release"
#endif
/** SWS_Os_00786 Counter handle; full uint32 domain, independent of table capacity. */
typedef uint32 CounterType;
/** SWS_Os_00794 OS Counter service value carrier; values are ticks (SWS_Os_00560). */
typedef uint64 TimeInMicrosecondsType;

/** Occurrence time request selector. */
typedef uint8 Dem_DTCRequestType;

/** Monitor status bits independent of UDS history. */
typedef uint8 Dem_MonitorStatusType;

/** Counter freeze or reset request. */
typedef uint8 Dem_DebounceResetStatusType;

/** Debouncing state bit mask. */
typedef uint8 Dem_DebouncingStateType;

/** Reason passed to the monitor initialization callback. */
typedef uint8 Dem_InitMonitorReasonType;

/** Nonzero ECUC handle identifying a monitor. */
typedef uint16 Dem_EventIdType;

/** Monitor report, qualified or provisional. */
typedef uint8 Dem_EventStatusType;

/** ISO 14229 status byte. */
typedef uint8 Dem_UdsStatusByteType;

/** Explicit start or end of an operation cycle. */
typedef uint8 Dem_OperationCycleStateType;

/** Diagnostic trouble code representation. */
typedef uint8 Dem_DTCFormatType;

/** DTC translation identifier returned to Dcm. */
typedef uint8 Dem_DTCTranslationFormatType;

/** Diagnostic trouble code memory origin. */
typedef uint16 Dem_DTCOriginType;

/** UDS severity filter mask. */
typedef uint8 Dem_DTCSeverityType;
#endif
