/** @file XCP on CAN Xcp_Types interface. */
#ifndef XCP_TYPES_H
#define XCP_TYPES_H

/* === Includes =========================================================== */
#include "Xcp_Version.h"
#include "ComStack_Types.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || \
    !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)
#error "Xcp_Types.h -> ComStack_Types.h: missing AUTOSAR release"
#elif (COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) || \
    (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp_Types.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
/** Logical byte range. Only calibration storage has a non-null write alias. */
typedef struct {
    uint32 address;    /**< Base in address extension zero. */
    uint32 size;       /**< Number of bytes in the bound object. */
    const uint8 *read; /**< Measurement or calibration symbol. */
    uint8 *write;      /**< Calibration symbol only. */
} Xcp_MemoryRegionType;

/** Immutable generated single-channel configuration. */
typedef struct {
    const Xcp_MemoryRegionType *regions; /**< Disjoint, sorted by address. */
    uint16 count;                        /**< Number of allowlisted objects. */
    PduIdType rx;                        /**< Incoming CTO handle. */
    PduIdType tx;                        /**< Outgoing CTO handle. */
    uint8 cto;                           /**< Fixed CAN payload, 8 or 12 bytes. */
} Xcp_ConfigType;
#endif
