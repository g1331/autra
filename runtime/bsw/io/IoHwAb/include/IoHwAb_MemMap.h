/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      IoHwAb_MemMap.h
 *  @module    IoHwAb  (BSW / I/O)
 *  @brief     Flat controlled mapping for IoHwAb: code .text, cleared state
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
#if defined(IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(IOHWAB_MEMMAP_VAR_ACTIVE) || defined(IOHWAB_MEMMAP_CODE_ACTIVE) || defined(IOHWAB_MEMMAP_CONFIG_ACTIVE)
#error "Nested IoHwAb memory section"
#endif
#define IOHWAB_MEMMAP_VAR_ACTIVE
#define IOHWAB_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef IOHWAB_MEMMAP_VAR_ACTIVE
#error "Unmatched IoHwAb cleared-variable section"
#endif
#undef IOHWAB_MEMMAP_VAR_ACTIVE
#undef IOHWAB_VAR_CLEARED
#elif defined(IOHWAB_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(IOHWAB_MEMMAP_CONFIG_ACTIVE) || defined(IOHWAB_MEMMAP_CODE_ACTIVE) || defined(IOHWAB_MEMMAP_VAR_ACTIVE)
#error "Nested IoHwAb memory section"
#endif
#define IOHWAB_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define IOHWAB_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(IOHWAB_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef IOHWAB_MEMMAP_CONFIG_ACTIVE
#error "Unmatched IoHwAb pre-build configuration section"
#endif
#undef IOHWAB_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef IOHWAB_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(IOHWAB_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_START_SEC_CODE
#if defined(IOHWAB_MEMMAP_VAR_ACTIVE) || defined(IOHWAB_MEMMAP_CODE_ACTIVE) || defined(IOHWAB_MEMMAP_CONFIG_ACTIVE)
#error "Nested IoHwAb memory section"
#endif
#define IOHWAB_MEMMAP_CODE_ACTIVE
#define IOHWAB_CODE MEMMAP_CODE(".text")
#elif defined(IOHWAB_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef IOHWAB_STOP_SEC_CODE
#ifndef IOHWAB_MEMMAP_CODE_ACTIVE
#error "Unmatched IoHwAb code section"
#endif
#undef IOHWAB_MEMMAP_CODE_ACTIVE
#undef IOHWAB_CODE
#else
#error "IoHwAb_MemMap requires exactly one supported marker"
#endif

#if defined(IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(IOHWAB_START_SEC_CODE) || defined(IOHWAB_STOP_SEC_CODE) ||                                       \
    defined(IOHWAB_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                            \
    defined(IOHWAB_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "IoHwAb_MemMap requires exactly one supported marker"
#endif
