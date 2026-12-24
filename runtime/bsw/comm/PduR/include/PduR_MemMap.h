/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      PduR_MemMap.h
 *  @module    PduR  (BSW / Communication)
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
#if defined(PDUR_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PDUR_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(PDUR_MEMMAP_VAR_ACTIVE) || defined(PDUR_MEMMAP_CODE_ACTIVE)
#error "Nested PduR memory section"
#endif
#define PDUR_MEMMAP_VAR_ACTIVE
#define PDUR_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(PDUR_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PDUR_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef PDUR_MEMMAP_VAR_ACTIVE
#error "Unmatched PduR cleared-variable section"
#endif
#undef PDUR_MEMMAP_VAR_ACTIVE
#undef PDUR_VAR_CLEARED
#elif defined(PDUR_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PDUR_START_SEC_CODE
#if defined(PDUR_MEMMAP_VAR_ACTIVE) || defined(PDUR_MEMMAP_CODE_ACTIVE)
#error "Nested PduR memory section"
#endif
#define PDUR_MEMMAP_CODE_ACTIVE
#define PDUR_CODE MEMMAP_CODE(".text")
#elif defined(PDUR_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PDUR_STOP_SEC_CODE
#ifndef PDUR_MEMMAP_CODE_ACTIVE
#error "Unmatched PduR code section"
#endif
#undef PDUR_MEMMAP_CODE_ACTIVE
#undef PDUR_CODE
#else
#error "PduR_MemMap requires exactly one supported marker"
#endif

#if defined(PDUR_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                \
    defined(PDUR_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(PDUR_START_SEC_CODE) || \
    defined(PDUR_STOP_SEC_CODE)
#error "PduR_MemMap requires exactly one supported marker"
#endif
