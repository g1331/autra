/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinIf_MemMap.h
 *  @module    LinIf  (BSW / Communication)
 *  @brief     Flat controlled mapping for LinIf: code .text, cleared state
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
#if defined(LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(LINIF_MEMMAP_VAR_ACTIVE) || defined(LINIF_MEMMAP_CODE_ACTIVE) || defined(LINIF_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinIf memory section"
#endif
#define LINIF_MEMMAP_VAR_ACTIVE
#define LINIF_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef LINIF_MEMMAP_VAR_ACTIVE
#error "Unmatched LinIf cleared-variable section"
#endif
#undef LINIF_MEMMAP_VAR_ACTIVE
#undef LINIF_VAR_CLEARED
#elif defined(LINIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(LINIF_MEMMAP_CONFIG_ACTIVE) || defined(LINIF_MEMMAP_CODE_ACTIVE) || defined(LINIF_MEMMAP_VAR_ACTIVE)
#error "Nested LinIf memory section"
#endif
#define LINIF_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define LINIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(LINIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef LINIF_MEMMAP_CONFIG_ACTIVE
#error "Unmatched LinIf pre-build configuration section"
#endif
#undef LINIF_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef LINIF_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(LINIF_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_START_SEC_CODE
#if defined(LINIF_MEMMAP_VAR_ACTIVE) || defined(LINIF_MEMMAP_CODE_ACTIVE) || defined(LINIF_MEMMAP_CONFIG_ACTIVE)
#error "Nested LinIf memory section"
#endif
#define LINIF_MEMMAP_CODE_ACTIVE
#define LINIF_CODE MEMMAP_CODE(".text")
#elif defined(LINIF_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef LINIF_STOP_SEC_CODE
#ifndef LINIF_MEMMAP_CODE_ACTIVE
#error "Unmatched LinIf code section"
#endif
#undef LINIF_MEMMAP_CODE_ACTIVE
#undef LINIF_CODE
#else
#error "LinIf_MemMap requires exactly one supported marker"
#endif

#if defined(LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(LINIF_START_SEC_CODE) || defined(LINIF_STOP_SEC_CODE) ||                                       \
    defined(LINIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                           \
    defined(LINIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "LinIf_MemMap requires exactly one supported marker"
#endif
