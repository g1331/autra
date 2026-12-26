/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_Internal.h
 *  @module    Can  (MCAL)
 *  @brief     Private driver operations; state remains in Can.c.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CAN_INTERNAL_H
#define CAN_INTERNAL_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_Version.h"
#include "Can_Host.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Can_Internal.h -> Can_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Can_Internal.h -> Can_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"

CAN_SEC_CODE Ecu_StatusType Can_InternalHostFlush(void);

CAN_SEC_CODE uint64 Can_InternalHostTransmitToken(void);

CAN_SEC_CODE Std_ReturnType Can_InternalHostCompleteTransmit(PduIdType handle, uint64 token);

/* A nonnull input has storage for at least eight bytes. Only dlc bytes are read. */
CAN_SEC_CODE Ecu_StatusType Can_InternalInject(uint32 id, uint8 dlc, const uint8 data[8], uint64 now_ms);

/* Private ingress for a frame already accepted by the platform, not host admission. */
CAN_SEC_CODE Ecu_StatusType Can_InternalRxIndication(uint32 id, uint8 dlc, const uint8 data[8], uint64 now_ms);

#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"

#endif
