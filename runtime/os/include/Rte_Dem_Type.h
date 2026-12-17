/** @file Diagnostic service application types. */
#ifndef RTE_DEM_TYPE_H
#define RTE_DEM_TYPE_H

/* === Includes =========================================================== */
#include "Rte_Type.h"

/* === Version Checks ===================================================== */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Rte_Dem_Type.h -> Rte_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Rte_Dem_Type.h -> Rte_Type.h: incompatible AUTOSAR release"
#endif

#endif
