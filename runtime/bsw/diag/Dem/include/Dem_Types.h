/** @file Diagnostic event monitor and DTC types for the selected Dem profile. */
#ifndef DEM_TYPES_H
#define DEM_TYPES_H

/* === Includes =========================================================== */
#include "Dem_Version.h"
#include "Std_Types.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Dem_Types.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem_Types.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* === Public Macros ====================================================== */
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
#define DEM_BUSY                       22u /**< A selection-dependent operation is in progress. */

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

/* === Public Types ======================================================= */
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

/** Pre-compile configuration selector. */
typedef uint8 Dem_ConfigType;

#endif
