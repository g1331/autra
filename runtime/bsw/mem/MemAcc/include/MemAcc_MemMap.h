/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemAcc_MemMap.h
 *  @module    MemAcc  (BSW / Memory)
 *  @brief     Flat controlled x64/bare-metal mapping for MemAcc code, state
 *             and pre-compile data. Repeated inclusion consumes balanced
 *             module markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(MEMACC_MEMMAP_VAR_ACTIVE) || defined(MEMACC_MEMMAP_CODE_ACTIVE) || defined(MEMACC_MEMMAP_CONFIG_ACTIVE)
#error "Nested MemAcc memory section"
#endif
#define MEMACC_MEMMAP_VAR_ACTIVE
#define MEMACC_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef MEMACC_MEMMAP_VAR_ACTIVE
#error "Unmatched MemAcc cleared-variable section"
#endif
#undef MEMACC_MEMMAP_VAR_ACTIVE
#undef MEMACC_VAR_CLEARED
#elif defined(MEMACC_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_START_SEC_CODE
#if defined(MEMACC_MEMMAP_VAR_ACTIVE) || defined(MEMACC_MEMMAP_CODE_ACTIVE) || defined(MEMACC_MEMMAP_CONFIG_ACTIVE)
#error "Nested MemAcc memory section"
#endif
#define MEMACC_MEMMAP_CODE_ACTIVE
#define MEMACC_CODE MEMMAP_CODE(".text")
#elif defined(MEMACC_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_STOP_SEC_CODE
#ifndef MEMACC_MEMMAP_CODE_ACTIVE
#error "Unmatched MemAcc code section"
#endif
#undef MEMACC_MEMMAP_CODE_ACTIVE
#undef MEMACC_CODE
#elif defined(MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(MEMACC_MEMMAP_VAR_ACTIVE) || defined(MEMACC_MEMMAP_CODE_ACTIVE) || defined(MEMACC_MEMMAP_CONFIG_ACTIVE)
#error "Nested MemAcc memory section"
#endif
#define MEMACC_MEMMAP_CONFIG_ACTIVE
#define MEMACC_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef MEMACC_MEMMAP_CONFIG_ACTIVE
#error "Unmatched MemAcc config section"
#endif
#undef MEMACC_MEMMAP_CONFIG_ACTIVE
#undef MEMACC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#else
#error "MemAcc_MemMap requires exactly one supported marker"
#endif

#if defined(MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(MEMACC_START_SEC_CODE) || defined(MEMACC_STOP_SEC_CODE) ||                                       \
    defined(MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||                                            \
    defined(MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "MemAcc_MemMap requires exactly one supported marker"
#endif
