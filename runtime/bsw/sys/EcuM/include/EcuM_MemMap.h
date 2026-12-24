/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      EcuM_MemMap.h
 *  @module    EcuM  (BSW / System)
 *  @brief     Flat controlled mapping for EcuM: code .text, cleared state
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
#if defined(ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(ECUM_MEMMAP_VAR_ACTIVE) || defined(ECUM_MEMMAP_CODE_ACTIVE) || defined(ECUM_MEMMAP_CONFIG_ACTIVE)
#error "Nested EcuM memory section"
#endif
#define ECUM_MEMMAP_VAR_ACTIVE
#define ECUM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef ECUM_MEMMAP_VAR_ACTIVE
#error "Unmatched EcuM cleared-variable section"
#endif
#undef ECUM_MEMMAP_VAR_ACTIVE
#undef ECUM_VAR_CLEARED
#elif defined(ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(ECUM_MEMMAP_CONFIG_ACTIVE) || defined(ECUM_MEMMAP_CODE_ACTIVE) || defined(ECUM_MEMMAP_VAR_ACTIVE)
#error "Nested EcuM memory section"
#endif
#define ECUM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define ECUM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef ECUM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched EcuM pre-build configuration section"
#endif
#undef ECUM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef ECUM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(ECUM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_START_SEC_CODE
#if defined(ECUM_MEMMAP_VAR_ACTIVE) || defined(ECUM_MEMMAP_CODE_ACTIVE) || defined(ECUM_MEMMAP_CONFIG_ACTIVE)
#error "Nested EcuM memory section"
#endif
#define ECUM_MEMMAP_CODE_ACTIVE
#define ECUM_CODE MEMMAP_CODE(".text")
#elif defined(ECUM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ECUM_STOP_SEC_CODE
#ifndef ECUM_MEMMAP_CODE_ACTIVE
#error "Unmatched EcuM code section"
#endif
#undef ECUM_MEMMAP_CODE_ACTIVE
#undef ECUM_CODE
#else
#error "EcuM_MemMap requires exactly one supported marker"
#endif

#if defined(ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(ECUM_START_SEC_CODE) || defined(ECUM_STOP_SEC_CODE) ||                                       \
    defined(ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                          \
    defined(ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "EcuM_MemMap requires exactly one supported marker"
#endif
