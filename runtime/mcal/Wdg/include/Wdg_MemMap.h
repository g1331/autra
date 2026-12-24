/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Wdg_MemMap.h
 *  @module    Wdg  (MCAL)
 *  @brief     Flat controlled mapping for Wdg: code .text, cleared state .bss,
 *             config .data.rel.ro. Repeated inclusion consumes balanced module
 *             markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(WDG_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(WDG_MEMMAP_VAR_ACTIVE) || defined(WDG_MEMMAP_CODE_ACTIVE) || \
    defined(WDG_MEMMAP_CONFIG_ACTIVE)
#error "Nested Wdg memory section"
#endif
#define WDG_MEMMAP_VAR_ACTIVE
#define WDG_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef WDG_MEMMAP_VAR_ACTIVE
#error "Unmatched Wdg cleared-variable section"
#endif
#undef WDG_MEMMAP_VAR_ACTIVE
#undef WDG_VAR_CLEARED
#elif defined(WDG_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(WDG_MEMMAP_CONFIG_ACTIVE) || defined(WDG_MEMMAP_CODE_ACTIVE) || \
    defined(WDG_MEMMAP_VAR_ACTIVE)
#error "Nested Wdg memory section"
#endif
#define WDG_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define WDG_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(WDG_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef WDG_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Wdg pre-build configuration section"
#endif
#undef WDG_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef WDG_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(WDG_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_START_SEC_CODE
#if defined(WDG_MEMMAP_VAR_ACTIVE) || defined(WDG_MEMMAP_CODE_ACTIVE) || \
    defined(WDG_MEMMAP_CONFIG_ACTIVE)
#error "Nested Wdg memory section"
#endif
#define WDG_MEMMAP_CODE_ACTIVE
#define WDG_CODE MEMMAP_CODE(".text")
#elif defined(WDG_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDG_STOP_SEC_CODE
#ifndef WDG_MEMMAP_CODE_ACTIVE
#error "Unmatched Wdg code section"
#endif
#undef WDG_MEMMAP_CODE_ACTIVE
#undef WDG_CODE
#else
#error "Wdg_MemMap requires exactly one supported marker"
#endif

#if defined(WDG_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(WDG_START_SEC_CODE) ||          \
    defined(WDG_STOP_SEC_CODE) || defined(WDG_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(WDG_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Wdg_MemMap requires exactly one supported marker"
#endif
