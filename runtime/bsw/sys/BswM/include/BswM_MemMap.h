/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM_MemMap.h
 *  @module    BswM  (BSW / System)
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
#if defined(BSWM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef BSWM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(BSWM_MEMMAP_VAR_ACTIVE) || defined(BSWM_MEMMAP_CODE_ACTIVE)
#error "Nested BswM memory section"
#endif
#define BSWM_MEMMAP_VAR_ACTIVE
#define BSWM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef BSWM_MEMMAP_VAR_ACTIVE
#error "Unmatched BswM cleared-variable section"
#endif
#undef BSWM_MEMMAP_VAR_ACTIVE
#undef BSWM_VAR_CLEARED
#elif defined(BSWM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef BSWM_START_SEC_CODE
#if defined(BSWM_MEMMAP_VAR_ACTIVE) || defined(BSWM_MEMMAP_CODE_ACTIVE)
#error "Nested BswM memory section"
#endif
#define BSWM_MEMMAP_CODE_ACTIVE
#define BSWM_CODE MEMMAP_CODE(".text")
#elif defined(BSWM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef BSWM_STOP_SEC_CODE
#ifndef BSWM_MEMMAP_CODE_ACTIVE
#error "Unmatched BswM code section"
#endif
#undef BSWM_MEMMAP_CODE_ACTIVE
#undef BSWM_CODE
#else
#error "BswM_MemMap requires exactly one supported marker"
#endif

#if defined(BSWM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                \
    defined(BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(BSWM_START_SEC_CODE) || \
    defined(BSWM_STOP_SEC_CODE)
#error "BswM_MemMap requires exactly one supported marker"
#endif
