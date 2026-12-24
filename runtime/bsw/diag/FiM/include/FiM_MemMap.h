/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      FiM_MemMap.h
 *  @module    FiM  (BSW / Diagnostic)
 *  @brief     Flat controlled x64 mapping: code .text, cleared state .bss.
 *  @details   Repeated inclusion consumes balanced module markers.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(FIM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(FIM_MEMMAP_VAR_ACTIVE) || defined(FIM_MEMMAP_CODE_ACTIVE) || \
    defined(FIM_MEMMAP_CONFIG_ACTIVE)
#error "Nested FiM memory section"
#endif
#define FIM_MEMMAP_VAR_ACTIVE
#define FIM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(FIM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef FIM_MEMMAP_VAR_ACTIVE
#error "Unmatched FiM cleared-variable section"
#endif
#undef FIM_MEMMAP_VAR_ACTIVE
#undef FIM_VAR_CLEARED
#elif defined(FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(FIM_MEMMAP_CONFIG_ACTIVE) || defined(FIM_MEMMAP_CODE_ACTIVE) || \
    defined(FIM_MEMMAP_VAR_ACTIVE)
#error "Nested FiM memory section"
#endif
#define FIM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef FIM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched FiM pre-build configuration section"
#endif
#undef FIM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(FIM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_START_SEC_CODE
#if defined(FIM_MEMMAP_VAR_ACTIVE) || defined(FIM_MEMMAP_CODE_ACTIVE) || \
    defined(FIM_MEMMAP_CONFIG_ACTIVE)
#error "Nested FiM memory section"
#endif
#define FIM_MEMMAP_CODE_ACTIVE
#define FIM_CODE MEMMAP_CODE(".text")
#elif defined(FIM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FIM_STOP_SEC_CODE
#ifndef FIM_MEMMAP_CODE_ACTIVE
#error "Unmatched FiM code section"
#endif
#undef FIM_MEMMAP_CODE_ACTIVE
#undef FIM_CODE
#else
#error "FiM_MemMap requires exactly one supported marker"
#endif

#if defined(FIM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(FIM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(FIM_START_SEC_CODE) ||          \
    defined(FIM_STOP_SEC_CODE) || defined(FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "FiM_MemMap requires exactly one supported marker"
#endif
