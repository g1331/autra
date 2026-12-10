/** @file
 * @brief Generated component contract; runtime implementation is separate.
 */
#ifndef RTE_CFG_H
#define RTE_CFG_H

/* === Includes =========================================================== */
#include "Rte_Version.h"
#include "Std_Types.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Rte_Cfg.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Rte_Cfg.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

#endif
