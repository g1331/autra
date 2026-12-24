/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio_MemMap.h
 *  @module    Dio  (MCAL)
 *  @brief     Flat controlled mapping for Dio: code .text, cleared state .bss,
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
#if defined(DIO_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(DIO_MEMMAP_VAR_ACTIVE) || defined(DIO_MEMMAP_CODE_ACTIVE) || \
    defined(DIO_MEMMAP_CONFIG_ACTIVE)
#error "Nested Dio memory section"
#endif
#define DIO_MEMMAP_VAR_ACTIVE
#define DIO_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef DIO_MEMMAP_VAR_ACTIVE
#error "Unmatched Dio cleared-variable section"
#endif
#undef DIO_MEMMAP_VAR_ACTIVE
#undef DIO_VAR_CLEARED
#elif defined(DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(DIO_MEMMAP_CONFIG_ACTIVE) || defined(DIO_MEMMAP_CODE_ACTIVE) || \
    defined(DIO_MEMMAP_VAR_ACTIVE)
#error "Nested Dio memory section"
#endif
#define DIO_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef DIO_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Dio pre-build configuration section"
#endif
#undef DIO_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(DIO_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_START_SEC_CODE
#if defined(DIO_MEMMAP_VAR_ACTIVE) || defined(DIO_MEMMAP_CODE_ACTIVE) || \
    defined(DIO_MEMMAP_CONFIG_ACTIVE)
#error "Nested Dio memory section"
#endif
#define DIO_MEMMAP_CODE_ACTIVE
#define DIO_CODE MEMMAP_CODE(".text")
#elif defined(DIO_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DIO_STOP_SEC_CODE
#ifndef DIO_MEMMAP_CODE_ACTIVE
#error "Unmatched Dio code section"
#endif
#undef DIO_MEMMAP_CODE_ACTIVE
#undef DIO_CODE
#else
#error "Dio_MemMap requires exactly one supported marker"
#endif

#if defined(DIO_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(DIO_START_SEC_CODE) ||          \
    defined(DIO_STOP_SEC_CODE) || defined(DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Dio_MemMap requires exactly one supported marker"
#endif
