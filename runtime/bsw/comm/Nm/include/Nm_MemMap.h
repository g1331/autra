/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Nm_MemMap.h
 *  @module    Nm  (BSW / Communication)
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
#if defined(NM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(NM_MEMMAP_VAR_ACTIVE) || defined(NM_MEMMAP_CODE_ACTIVE)
#error "Nested Nm memory section"
#endif
#define NM_MEMMAP_VAR_ACTIVE
#define NM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef NM_MEMMAP_VAR_ACTIVE
#error "Unmatched Nm cleared-variable section"
#endif
#undef NM_MEMMAP_VAR_ACTIVE
#undef NM_VAR_CLEARED
#elif defined(NM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NM_START_SEC_CODE
#if defined(NM_MEMMAP_VAR_ACTIVE) || defined(NM_MEMMAP_CODE_ACTIVE)
#error "Nested Nm memory section"
#endif
#define NM_MEMMAP_CODE_ACTIVE
#define NM_CODE MEMMAP_CODE(".text")
#elif defined(NM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NM_STOP_SEC_CODE
#ifndef NM_MEMMAP_CODE_ACTIVE
#error "Unmatched Nm code section"
#endif
#undef NM_MEMMAP_CODE_ACTIVE
#undef NM_CODE
#else
#error "Nm_MemMap requires exactly one supported marker"
#endif

#if defined(NM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                              \
    defined(NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(NM_START_SEC_CODE) || \
    defined(NM_STOP_SEC_CODE)
#error "Nm_MemMap requires exactly one supported marker"
#endif
