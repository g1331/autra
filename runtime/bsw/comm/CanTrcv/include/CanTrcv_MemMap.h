/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTrcv_MemMap.h
 *  @module    CanTrcv  (BSW / Communication)
 *  @brief     Flat controlled mapping for CanTrcv: code .text, cleared state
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
#if defined(CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(CANTRCV_MEMMAP_VAR_ACTIVE) || defined(CANTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(CANTRCV_MEMMAP_CONFIG_ACTIVE)
#error "Nested CanTrcv memory section"
#endif
#define CANTRCV_MEMMAP_VAR_ACTIVE
#define CANTRCV_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef CANTRCV_MEMMAP_VAR_ACTIVE
#error "Unmatched CanTrcv cleared-variable section"
#endif
#undef CANTRCV_MEMMAP_VAR_ACTIVE
#undef CANTRCV_VAR_CLEARED
#elif defined(CANTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(CANTRCV_MEMMAP_CONFIG_ACTIVE) || defined(CANTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(CANTRCV_MEMMAP_VAR_ACTIVE)
#error "Nested CanTrcv memory section"
#endif
#define CANTRCV_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define CANTRCV_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(CANTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef CANTRCV_MEMMAP_CONFIG_ACTIVE
#error "Unmatched CanTrcv pre-build configuration section"
#endif
#undef CANTRCV_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef CANTRCV_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(CANTRCV_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_START_SEC_CODE
#if defined(CANTRCV_MEMMAP_VAR_ACTIVE) || defined(CANTRCV_MEMMAP_CODE_ACTIVE) || \
    defined(CANTRCV_MEMMAP_CONFIG_ACTIVE)
#error "Nested CanTrcv memory section"
#endif
#define CANTRCV_MEMMAP_CODE_ACTIVE
#define CANTRCV_CODE MEMMAP_CODE(".text")
#elif defined(CANTRCV_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTRCV_STOP_SEC_CODE
#ifndef CANTRCV_MEMMAP_CODE_ACTIVE
#error "Unmatched CanTrcv code section"
#endif
#undef CANTRCV_MEMMAP_CODE_ACTIVE
#undef CANTRCV_CODE
#else
#error "CanTrcv_MemMap requires exactly one supported marker"
#endif

#if defined(CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                   \
    defined(CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(CANTRCV_START_SEC_CODE) || \
    defined(CANTRCV_STOP_SEC_CODE) ||                                                       \
    defined(CANTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                          \
    defined(CANTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "CanTrcv_MemMap requires exactly one supported marker"
#endif
