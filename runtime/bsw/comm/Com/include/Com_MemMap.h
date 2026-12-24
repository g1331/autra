/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Com_MemMap.h
 *  @module    Com  (BSW / Communication)
 *  @brief     Flat controlled x64 mapping: code .text, cleared state .bss.
 *  @details   Repeated inclusion consumes balanced module markers. Native host
 *             TLS remains in the toolchain's TLS sections. This mapping makes
 *             no MCU placement claim.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(COM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(COM_MEMMAP_VAR_ACTIVE) || defined(COM_MEMMAP_CODE_ACTIVE)
#error "Nested Com memory section"
#endif
#define COM_MEMMAP_VAR_ACTIVE
#define COM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef COM_MEMMAP_VAR_ACTIVE
#error "Unmatched Com cleared-variable section"
#endif
#undef COM_MEMMAP_VAR_ACTIVE
#undef COM_VAR_CLEARED
#elif defined(COM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef COM_START_SEC_CODE
#if defined(COM_MEMMAP_VAR_ACTIVE) || defined(COM_MEMMAP_CODE_ACTIVE)
#error "Nested Com memory section"
#endif
#define COM_MEMMAP_CODE_ACTIVE
#define COM_CODE MEMMAP_CODE(".text")
#elif defined(COM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef COM_STOP_SEC_CODE
#ifndef COM_MEMMAP_CODE_ACTIVE
#error "Unmatched Com code section"
#endif
#undef COM_MEMMAP_CODE_ACTIVE
#undef COM_CODE
#else
#error "Com_MemMap requires exactly one supported marker"
#endif

#if defined(COM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                               \
    defined(COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(COM_START_SEC_CODE) || \
    defined(COM_STOP_SEC_CODE)
#error "Com_MemMap requires exactly one supported marker"
#endif
