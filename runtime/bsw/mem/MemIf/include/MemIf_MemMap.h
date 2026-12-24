/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemIf_MemMap.h
 *  @module    MemIf  (BSW / Memory)
 *  @brief     Flat controlled x64/bare-metal mapping for MemIf code and
 *             pre-compile configuration. Repeated inclusion consumes balanced
 *             module markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(MEMIF_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMIF_START_SEC_CODE
#if defined(MEMIF_MEMMAP_CODE_ACTIVE) || defined(MEMIF_MEMMAP_CONFIG_ACTIVE)
#error "Nested MemIf memory section"
#endif
#define MEMIF_MEMMAP_CODE_ACTIVE
#define MEMIF_CODE MEMMAP_CODE(".text")
#elif defined(MEMIF_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMIF_STOP_SEC_CODE
#ifndef MEMIF_MEMMAP_CODE_ACTIVE
#error "Unmatched MemIf code section"
#endif
#undef MEMIF_MEMMAP_CODE_ACTIVE
#undef MEMIF_CODE
#elif defined(MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(MEMIF_MEMMAP_CODE_ACTIVE) || defined(MEMIF_MEMMAP_CONFIG_ACTIVE)
#error "Nested MemIf memory section"
#endif
#define MEMIF_MEMMAP_CONFIG_ACTIVE
#define MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef MEMIF_MEMMAP_CONFIG_ACTIVE
#error "Unmatched MemIf config section"
#endif
#undef MEMIF_MEMMAP_CONFIG_ACTIVE
#undef MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED
#else
#error "MemIf_MemMap requires exactly one supported marker"
#endif

#if defined(MEMIF_START_SEC_CODE) || defined(MEMIF_STOP_SEC_CODE) || \
    defined(MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||     \
    defined(MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "MemIf_MemMap requires exactly one supported marker"
#endif
