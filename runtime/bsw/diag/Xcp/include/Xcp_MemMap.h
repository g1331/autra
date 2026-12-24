/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Xcp_MemMap.h
 *  @module    Xcp  (BSW / Diagnostic)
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
#if defined(XCP_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(XCP_MEMMAP_VAR_ACTIVE) || defined(XCP_MEMMAP_CODE_ACTIVE) || \
    defined(XCP_MEMMAP_CONFIG_ACTIVE)
#error "Nested Xcp memory section"
#endif
#define XCP_MEMMAP_VAR_ACTIVE
#define XCP_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef XCP_MEMMAP_VAR_ACTIVE
#error "Unmatched Xcp cleared-variable section"
#endif
#undef XCP_MEMMAP_VAR_ACTIVE
#undef XCP_VAR_CLEARED
#elif defined(XCP_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(XCP_MEMMAP_CONFIG_ACTIVE) || defined(XCP_MEMMAP_CODE_ACTIVE) || \
    defined(XCP_MEMMAP_VAR_ACTIVE)
#error "Nested Xcp memory section"
#endif
#define XCP_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define XCP_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(XCP_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef XCP_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Xcp pre-build configuration section"
#endif
#undef XCP_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef XCP_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(XCP_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_START_SEC_CODE
#if defined(XCP_MEMMAP_VAR_ACTIVE) || defined(XCP_MEMMAP_CODE_ACTIVE) || \
    defined(XCP_MEMMAP_CONFIG_ACTIVE)
#error "Nested Xcp memory section"
#endif
#define XCP_MEMMAP_CODE_ACTIVE
#define XCP_CODE MEMMAP_CODE(".text")
#elif defined(XCP_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef XCP_STOP_SEC_CODE
#ifndef XCP_MEMMAP_CODE_ACTIVE
#error "Unmatched Xcp code section"
#endif
#undef XCP_MEMMAP_CODE_ACTIVE
#undef XCP_CODE
#else
#error "Xcp_MemMap requires exactly one supported marker"
#endif

#if defined(XCP_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(XCP_START_SEC_CODE) ||          \
    defined(XCP_STOP_SEC_CODE) || defined(XCP_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(XCP_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Xcp_MemMap requires exactly one supported marker"
#endif
