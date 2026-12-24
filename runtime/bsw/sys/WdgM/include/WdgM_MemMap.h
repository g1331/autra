/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgM_MemMap.h
 *  @module    WdgM  (BSW / System)
 *  @brief     Flat controlled mapping for WdgM: code .text, cleared state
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
#if defined(WDGM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(WDGM_MEMMAP_VAR_ACTIVE) || defined(WDGM_MEMMAP_CODE_ACTIVE) || defined(WDGM_MEMMAP_CONFIG_ACTIVE)
#error "Nested WdgM memory section"
#endif
#define WDGM_MEMMAP_VAR_ACTIVE
#define WDGM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(WDGM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef WDGM_MEMMAP_VAR_ACTIVE
#error "Unmatched WdgM cleared-variable section"
#endif
#undef WDGM_MEMMAP_VAR_ACTIVE
#undef WDGM_VAR_CLEARED
#elif defined(WDGM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(WDGM_MEMMAP_CONFIG_ACTIVE) || defined(WDGM_MEMMAP_CODE_ACTIVE) || defined(WDGM_MEMMAP_VAR_ACTIVE)
#error "Nested WdgM memory section"
#endif
#define WDGM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define WDGM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(WDGM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef WDGM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched WdgM pre-build configuration section"
#endif
#undef WDGM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef WDGM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(WDGM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_START_SEC_CODE
#if defined(WDGM_MEMMAP_VAR_ACTIVE) || defined(WDGM_MEMMAP_CODE_ACTIVE) || defined(WDGM_MEMMAP_CONFIG_ACTIVE)
#error "Nested WdgM memory section"
#endif
#define WDGM_MEMMAP_CODE_ACTIVE
#define WDGM_CODE MEMMAP_CODE(".text")
#elif defined(WDGM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGM_STOP_SEC_CODE
#ifndef WDGM_MEMMAP_CODE_ACTIVE
#error "Unmatched WdgM code section"
#endif
#undef WDGM_MEMMAP_CODE_ACTIVE
#undef WDGM_CODE
#else
#error "WdgM_MemMap requires exactly one supported marker"
#endif

#if defined(WDGM_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(WDGM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(WDGM_START_SEC_CODE) || defined(WDGM_STOP_SEC_CODE) ||                                       \
    defined(WDGM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                          \
    defined(WDGM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "WdgM_MemMap requires exactly one supported marker"
#endif
