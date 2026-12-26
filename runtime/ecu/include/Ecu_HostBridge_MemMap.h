/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostBridge_MemMap.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Code mapping for the host-only batch bridge in the native .text
 *             section.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"

#if (defined(ECU_HOSTBRIDGE_START_SEC_CODE) + defined(ECU_HOSTBRIDGE_STOP_SEC_CODE)) != 1
#error "Ecu_HostBridge_MemMap requires exactly one code marker"
#endif
#if defined(ECU_HOSTBRIDGE_START_SEC_CODE)
#undef ECU_HOSTBRIDGE_START_SEC_CODE
#ifdef ECU_HOSTBRIDGE_SEC_CODE
#error "Nested Ecu_HostBridge code section"
#endif
#define ECU_HOSTBRIDGE_SEC_CODE MEMMAP_CODE(".text")
#elif defined(ECU_HOSTBRIDGE_STOP_SEC_CODE)
#undef ECU_HOSTBRIDGE_STOP_SEC_CODE
#ifndef ECU_HOSTBRIDGE_SEC_CODE
#error "Unmatched Ecu_HostBridge code section"
#endif
#undef ECU_HOSTBRIDGE_SEC_CODE
#endif
