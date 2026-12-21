/** @file Function inhibition types. */
#ifndef FIM_TYPES_H
#define FIM_TYPES_H

/* === Includes =========================================================== */
#include "FiM_Version.h"
#include "Std_Types.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "FiM_Types.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM_Types.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
typedef uint16 FiM_FunctionIdType; /**< Function handle, independent of the table index. */
typedef struct FiM_ConfigTag FiM_ConfigType; /**< Pre-compile selection accepts NULL_PTR only. */
#endif
