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
#define DEM_EVENT_STATUS_PASSED       0u        /**< Qualified passed result. */
#define DEM_EVENT_STATUS_FAILED       1u        /**< Qualified failed result. */
#define DEM_EVENT_STATUS_PREPASSED    2u        /**< Provisional passed result. */
#define DEM_EVENT_STATUS_PREFAILED    3u        /**< Provisional failed result. */
#define DEM_CYCLE_STATE_START         0u        /**< Start the operation cycle. */
#define DEM_CYCLE_STATE_END           1u        /**< End the operation cycle. */
#define DEM_UDS_STATUS_TF             0x01u     /**< Current test failed. */
#define DEM_UDS_STATUS_TFTOC          0x02u     /**< Test failed this operation cycle. */
#define DEM_UDS_STATUS_PDTC           0x04u     /**< Pending DTC. */
#define DEM_UDS_STATUS_CDTC           0x08u     /**< Confirmed DTC. */
#define DEM_UDS_STATUS_TNCSLC         0x10u     /**< Test not completed since last clear. */
#define DEM_UDS_STATUS_TFSLC          0x20u     /**< Test failed since last clear. */
#define DEM_UDS_STATUS_TNCTOC         0x40u     /**< Test not completed this operation cycle. */
#define DEM_DTC_FORMAT_UDS            1u        /**< Three-byte UDS DTC. */
#define DEM_DTC_ORIGIN_PRIMARY_MEMORY 1u        /**< Primary diagnostic event memory. */
#define DEM_DTC_GROUP_ALL_DTCS        0xFFFFFFu /**< All configured UDS DTCs. */
#define DEM_PENDING                   4u        /**< Call the asynchronous operation again. */
#define DEM_CLEAR_MEMORY_ERROR        6u        /**< Nonvolatile clear failed. */
#define DEM_WRONG_DTC                 8u        /**< DTC or group is unknown. */
#define DEM_WRONG_DTCORIGIN           9u        /**< DTC origin is unsupported. */
#define DEM_NO_SUCH_ELEMENT           10u       /**< Filter enumeration is exhausted. */
#define DEM_BUSY                      22u /**< A selection-dependent operation is in progress. */

/* === Public Types ======================================================= */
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

/** Diagnostic trouble code memory origin. */
typedef uint16 Dem_DTCOriginType;

/** UDS severity filter mask. */
typedef uint8 Dem_DTCSeverityType;

/** Pre-compile configuration selector. */
typedef uint8 Dem_ConfigType;

#endif
