/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanNm_MemMap.h
 *  @module    CanNm  (BSW / Communication)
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
#if defined(CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(CANNM_MEMMAP_VAR_ACTIVE) || defined(CANNM_MEMMAP_CODE_ACTIVE)
#error "Nested CanNm memory section"
#endif
#define CANNM_MEMMAP_VAR_ACTIVE
#define CANNM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef CANNM_MEMMAP_VAR_ACTIVE
#error "Unmatched CanNm cleared-variable section"
#endif
#undef CANNM_MEMMAP_VAR_ACTIVE
#undef CANNM_VAR_CLEARED
#elif defined(CANNM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANNM_START_SEC_CODE
#if defined(CANNM_MEMMAP_VAR_ACTIVE) || defined(CANNM_MEMMAP_CODE_ACTIVE)
#error "Nested CanNm memory section"
#endif
#define CANNM_MEMMAP_CODE_ACTIVE
#define CANNM_CODE MEMMAP_CODE(".text")
#elif defined(CANNM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANNM_STOP_SEC_CODE
#ifndef CANNM_MEMMAP_CODE_ACTIVE
#error "Unmatched CanNm code section"
#endif
#undef CANNM_MEMMAP_CODE_ACTIVE
#undef CANNM_CODE
#else
#error "CanNm_MemMap requires exactly one supported marker"
#endif

#if defined(CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                 \
    defined(CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(CANNM_START_SEC_CODE) || \
    defined(CANNM_STOP_SEC_CODE)
#error "CanNm_MemMap requires exactly one supported marker"
#endif
