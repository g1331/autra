/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTp_Internal.h
 *  @module    CanTp  (BSW / Communication)
 *  @brief     Private receive ordering adapter for the controlled ECU owner.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANTP_INTERNAL_H
#define CANTP_INTERNAL_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTp_Version.h"
#include "CanTp.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanTp_Internal.h -> CanTp_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTp_Internal.h -> CanTp_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define CANTP_START_SEC_CODE
#include "CanTp_MemMap.h"

/** The serialized ECU owner brackets Can_MainFunction_Read with this ordering hint.
 * TRUE means that epoch's main function is still pending; FALSE ends the receive call.
 * It supplies ordering only, without a clock or a change to standard CanTp callbacks.
 */
CANTP_SEC_CODE void Ecu_CanTpReceptionBeforeMain(boolean pending);

#define CANTP_STOP_SEC_CODE
#include "CanTp_MemMap.h"

#endif
