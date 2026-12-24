/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgIf_MemMap.h
 *  @module    WdgIf  (BSW / System)
 *  @brief     Flat controlled mapping for WdgIf: code .text, config
 *             .data.rel.ro.
 *  @details   Repeated inclusion consumes balanced module markers.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(WDGIF_MEMMAP_CONFIG_ACTIVE) || defined(WDGIF_MEMMAP_CODE_ACTIVE)
#error "Nested WdgIf memory section"
#endif
#define WDGIF_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define WDGIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef WDGIF_MEMMAP_CONFIG_ACTIVE
#error "Unmatched WdgIf pre-build configuration section"
#endif
#undef WDGIF_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef WDGIF_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(WDGIF_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGIF_START_SEC_CODE
#if defined(WDGIF_MEMMAP_CODE_ACTIVE) || defined(WDGIF_MEMMAP_CONFIG_ACTIVE)
#error "Nested WdgIf memory section"
#endif
#define WDGIF_MEMMAP_CODE_ACTIVE
#define WDGIF_CODE MEMMAP_CODE(".text")
#elif defined(WDGIF_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef WDGIF_STOP_SEC_CODE
#ifndef WDGIF_MEMMAP_CODE_ACTIVE
#error "Unmatched WdgIf code section"
#endif
#undef WDGIF_MEMMAP_CODE_ACTIVE
#undef WDGIF_CODE
#else
#error "WdgIf_MemMap requires exactly one supported marker"
#endif

#if defined(WDGIF_START_SEC_CODE) || defined(WDGIF_STOP_SEC_CODE) || \
    defined(WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||     \
    defined(WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "WdgIf_MemMap requires exactly one supported marker"
#endif
