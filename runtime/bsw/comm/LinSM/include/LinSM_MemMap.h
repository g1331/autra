/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinSM_MemMap.h
 *  @module    LinSM  (BSW / Communication)
 *  @brief     Flat controlled mapping for LinSM: code .text, cleared state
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
#if defined(LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(LINSM_MEMMAP_VAR_ACTIVE) || defined(LINSM_MEMMAP_CODE_ACTIVE) || defined(LINSM_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinSM memory section"
#endif
#define LINSM_MEMMAP_VAR_ACTIVE
#define LINSM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef LINSM_MEMMAP_VAR_ACTIVE
#error "Unmatched LinSM cleared-variable section"
#endif
#undef LINSM_MEMMAP_VAR_ACTIVE
#undef LINSM_VAR_CLEARED
#elif defined(LINSM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(LINSM_MEMMAP_CONFIG_ACTIVE) || defined(LINSM_MEMMAP_CODE_ACTIVE) || defined(LINSM_MEMMAP_VAR_ACTIVE)
#error "Nested LinSM memory section"
#endif
#define LINSM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define LINSM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(LINSM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef LINSM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched LinSM pre-build configuration section"
#endif
#undef LINSM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef LINSM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(LINSM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_START_SEC_CODE
#if defined(LINSM_MEMMAP_VAR_ACTIVE) || defined(LINSM_MEMMAP_CODE_ACTIVE) || defined(LINSM_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinSM memory section"
#endif
#define LINSM_MEMMAP_CODE_ACTIVE
#define LINSM_CODE MEMMAP_CODE(".text")
#elif defined(LINSM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINSM_STOP_SEC_CODE
#ifndef LINSM_MEMMAP_CODE_ACTIVE
#error "Unmatched LinSM code section"
#endif
#undef LINSM_MEMMAP_CODE_ACTIVE
#undef LINSM_CODE
#else
#error "LinSM_MemMap requires exactly one supported marker"
#endif

#if defined(LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(LINSM_START_SEC_CODE) || defined(LINSM_STOP_SEC_CODE) ||                                       \
    defined(LINSM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                           \
    defined(LINSM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "LinSM_MemMap requires exactly one supported marker"
#endif
