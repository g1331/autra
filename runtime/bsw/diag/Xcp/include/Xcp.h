/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Xcp.h
 *  @module    Xcp  (BSW / Diagnostic)
 *  @brief     XCP on CAN Xcp interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef XCP_H
#define XCP_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Xcp_Version.h"
#include "Xcp_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Xcp.h -> MemMap_Version.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.h -> MemMap_Version.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"

/** Initialize the CTO slave.
 * @param[in] ConfigPtr Generated channel configuration.
 * @par Return
 * None.
 * Preconditions: No active transfers.
 * Context: Startup task.
 * Reentrancy: Non-reentrant for the same channel.
 * Ownership: Configuration and objects have static lifetime.
 */
XCP_CODE void Xcp_Init(const Xcp_ConfigType *ConfigPtr);

#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"

#endif
