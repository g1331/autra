/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      NvM_MemMap.h
 *  @module    NvM  (BSW / Memory)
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
#if defined(NVM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(NVM_MEMMAP_VAR_ACTIVE) || defined(NVM_MEMMAP_CODE_ACTIVE) || \
    defined(NVM_MEMMAP_CONFIG_ACTIVE)
#error "Nested NvM memory section"
#endif
#define NVM_MEMMAP_VAR_ACTIVE
#define NVM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef NVM_MEMMAP_VAR_ACTIVE
#error "Unmatched NvM cleared-variable section"
#endif
#undef NVM_MEMMAP_VAR_ACTIVE
#undef NVM_VAR_CLEARED
#elif defined(NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(NVM_MEMMAP_CONFIG_ACTIVE) || defined(NVM_MEMMAP_CODE_ACTIVE) || \
    defined(NVM_MEMMAP_VAR_ACTIVE)
#error "Nested NvM memory section"
#endif
#define NVM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef NVM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched NvM pre-build configuration section"
#endif
#undef NVM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(NVM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_START_SEC_CODE
#if defined(NVM_MEMMAP_VAR_ACTIVE) || defined(NVM_MEMMAP_CODE_ACTIVE) || \
    defined(NVM_MEMMAP_CONFIG_ACTIVE)
#error "Nested NvM memory section"
#endif
#define NVM_MEMMAP_CODE_ACTIVE
#define NVM_CODE MEMMAP_CODE(".text")
#elif defined(NVM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef NVM_STOP_SEC_CODE
#ifndef NVM_MEMMAP_CODE_ACTIVE
#error "Unmatched NvM code section"
#endif
#undef NVM_MEMMAP_CODE_ACTIVE
#undef NVM_CODE
#else
#error "NvM_MemMap requires exactly one supported marker"
#endif

#if defined(NVM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(NVM_START_SEC_CODE) ||          \
    defined(NVM_STOP_SEC_CODE) || defined(NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "NvM_MemMap requires exactly one supported marker"
#endif
