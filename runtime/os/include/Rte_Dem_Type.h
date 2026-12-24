/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Rte_Dem_Type.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Diagnostic service application types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef RTE_DEM_TYPE_H
#define RTE_DEM_TYPE_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Rte_Type.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Rte_Dem_Type.h -> Rte_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Rte_Dem_Type.h -> Rte_Type.h: incompatible AUTOSAR release"
#endif

#endif
