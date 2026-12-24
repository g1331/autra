/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fee_MemMap.h
 *  @module    Fee  (BSW / Memory)
 *  @brief     Flat controlled x64/bare-metal mapping: code .text, cleared
 *             state .bss, config .rodata. Repeated inclusion consumes balanced
 *             module markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(FEE_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(FEE_MEMMAP_VAR_ACTIVE) || defined(FEE_MEMMAP_CODE_ACTIVE) || \
    defined(FEE_MEMMAP_CONFIG_ACTIVE)
#error "Nested Fee memory section"
#endif
#define FEE_MEMMAP_VAR_ACTIVE
#define FEE_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef FEE_MEMMAP_VAR_ACTIVE
#error "Unmatched Fee cleared-variable section"
#endif
#undef FEE_MEMMAP_VAR_ACTIVE
#undef FEE_VAR_CLEARED
#elif defined(FEE_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_START_SEC_CODE
#if defined(FEE_MEMMAP_VAR_ACTIVE) || defined(FEE_MEMMAP_CODE_ACTIVE) || \
    defined(FEE_MEMMAP_CONFIG_ACTIVE)
#error "Nested Fee memory section"
#endif
#define FEE_MEMMAP_CODE_ACTIVE
#define FEE_CODE MEMMAP_CODE(".text")
#elif defined(FEE_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_STOP_SEC_CODE
#ifndef FEE_MEMMAP_CODE_ACTIVE
#error "Unmatched Fee code section"
#endif
#undef FEE_MEMMAP_CODE_ACTIVE
#undef FEE_CODE
#elif defined(FEE_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(FEE_MEMMAP_VAR_ACTIVE) || defined(FEE_MEMMAP_CODE_ACTIVE) || \
    defined(FEE_MEMMAP_CONFIG_ACTIVE)
#error "Nested Fee memory section"
#endif
#define FEE_MEMMAP_CONFIG_ACTIVE
#define FEE_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(FEE_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FEE_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef FEE_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Fee config section"
#endif
#undef FEE_MEMMAP_CONFIG_ACTIVE
#undef FEE_CONFIG_DATA_PREBUILD_UNSPECIFIED
#else
#error "Fee_MemMap requires exactly one supported marker"
#endif

#if defined(FEE_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(FEE_START_SEC_CODE) ||          \
    defined(FEE_STOP_SEC_CODE) || defined(FEE_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(FEE_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Fee_MemMap requires exactly one supported marker"
#endif
