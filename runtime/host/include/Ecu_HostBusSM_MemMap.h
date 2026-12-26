/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostBusSM_MemMap.h
 *  @module    Ecu  (Host / Simulation Adapter)
 *  @brief     Flat controlled x64 mapping: code .text, cleared state .bss.
 *  @details   Repeated inclusion consumes balanced module markers. Native host
 *             TLS remains in the toolchain's TLS sections. This mapping makes
 *             no MCU placement claim.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(ECU_HOSTBUSSM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECU_HOSTBUSSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(ECU_HOSTBUSSM_MEMMAP_VAR_ACTIVE) || defined(ECU_HOSTBUSSM_MEMMAP_CODE_ACTIVE)
#error "Nested Ecu_HostBusSM memory section"
#endif
#define ECU_HOSTBUSSM_MEMMAP_VAR_ACTIVE
#define ECU_HOSTBUSSM_SEC_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(ECU_HOSTBUSSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECU_HOSTBUSSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef ECU_HOSTBUSSM_MEMMAP_VAR_ACTIVE
#error "Unmatched Ecu_HostBusSM cleared-variable section"
#endif
#undef ECU_HOSTBUSSM_MEMMAP_VAR_ACTIVE
#undef ECU_HOSTBUSSM_SEC_VAR_CLEARED
#elif defined(ECU_HOSTBUSSM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECU_HOSTBUSSM_START_SEC_CODE
#if defined(ECU_HOSTBUSSM_MEMMAP_VAR_ACTIVE) || defined(ECU_HOSTBUSSM_MEMMAP_CODE_ACTIVE)
#error "Nested Ecu_HostBusSM memory section"
#endif
#define ECU_HOSTBUSSM_MEMMAP_CODE_ACTIVE
#define ECU_HOSTBUSSM_SEC_CODE MEMMAP_CODE(".text")
#elif defined(ECU_HOSTBUSSM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECU_HOSTBUSSM_STOP_SEC_CODE
#ifndef ECU_HOSTBUSSM_MEMMAP_CODE_ACTIVE
#error "Unmatched Ecu_HostBusSM code section"
#endif
#undef ECU_HOSTBUSSM_MEMMAP_CODE_ACTIVE
#undef ECU_HOSTBUSSM_SEC_CODE
#else
#error "Ecu_HostBusSM_MemMap requires exactly one supported marker"
#endif

#if defined(ECU_HOSTBUSSM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                         \
    defined(ECU_HOSTBUSSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(ECU_HOSTBUSSM_START_SEC_CODE) || \
    defined(ECU_HOSTBUSSM_STOP_SEC_CODE)
#error "Ecu_HostBusSM_MemMap requires exactly one supported marker"
#endif
