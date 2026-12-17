/** @file Watchdog Interface (WdgIf) shared operating mode types. */
#ifndef WDGIF_TYPES_H
#define WDGIF_TYPES_H

/* === Includes =========================================================== */
#include "WdgIf_Version.h"
#include "Std_Types.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDGIF_AR_RELEASE_MAJOR_VERSION) || !defined(WDGIF_AR_RELEASE_MINOR_VERSION)
#error "WdgIf_Types.h -> WdgIf_Version.h: missing AUTOSAR release"
#elif (WDGIF_AR_RELEASE_MAJOR_VERSION != 4U) || (WDGIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgIf_Types.h -> WdgIf_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "WdgIf_Types.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgIf_Types.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
/** SWS_WdgIf_00061: Watchdog driver operating mode shared across WdgM, WdgIf, and Wdg. */
typedef enum {
    WDGIF_OFF_MODE = 0x00u,  /**< Watchdog driver is disabled (switched off). */
    WDGIF_SLOW_MODE = 0x01u, /**< Watchdog driver uses the long timeout period. */
    WDGIF_FAST_MODE = 0x02u  /**< Watchdog driver uses the short timeout period. */
} WdgIf_ModeType;

#endif
