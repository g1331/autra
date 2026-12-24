/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv_MemMap.h
 *  @module    LinTrcv  (BSW / Communication)
 *  @brief     Flat controlled mapping for LinTrcv: code .text, cleared state
 *             .bss, config .data.rel.ro. Repeated inclusion consumes balanced
 *             module markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(LINTRCV_MEMMAP_VAR_ACTIVE) || defined(LINTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(LINTRCV_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinTrcv memory section"
#endif
#define LINTRCV_MEMMAP_VAR_ACTIVE
#define LINTRCV_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef LINTRCV_MEMMAP_VAR_ACTIVE
#error "Unmatched LinTrcv cleared-variable section"
#endif
#undef LINTRCV_MEMMAP_VAR_ACTIVE
#undef LINTRCV_VAR_CLEARED
#elif defined(LINTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(LINTRCV_MEMMAP_CONFIG_ACTIVE) || defined(LINTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(LINTRCV_MEMMAP_VAR_ACTIVE)
#error "Nested LinTrcv memory section"
#endif
#define LINTRCV_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define LINTRCV_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(LINTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef LINTRCV_MEMMAP_CONFIG_ACTIVE
#error "Unmatched LinTrcv pre-build configuration section"
#endif
#undef LINTRCV_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef LINTRCV_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(LINTRCV_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_START_SEC_CODE
#if defined(LINTRCV_MEMMAP_VAR_ACTIVE) || defined(LINTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(LINTRCV_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinTrcv memory section"
#endif
#define LINTRCV_MEMMAP_CODE_ACTIVE
#define LINTRCV_CODE MEMMAP_CODE(".text")
#elif defined(LINTRCV_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINTRCV_STOP_SEC_CODE
#ifndef LINTRCV_MEMMAP_CODE_ACTIVE
#error "Unmatched LinTrcv code section"
#endif
#undef LINTRCV_MEMMAP_CODE_ACTIVE
#undef LINTRCV_CODE
#else
#error "LinTrcv_MemMap requires exactly one supported marker"
#endif

#if defined(LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                   \
    defined(LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(LINTRCV_START_SEC_CODE) || \
    defined(LINTRCV_STOP_SEC_CODE) ||                                                       \
    defined(LINTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                          \
    defined(LINTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "LinTrcv_MemMap requires exactly one supported marker"
#endif
