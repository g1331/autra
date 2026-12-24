/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTp_MemMap.h
 *  @module    CanTp  (BSW / Communication)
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
#if defined(CANTP_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTP_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(CANTP_MEMMAP_VAR_ACTIVE) || defined(CANTP_MEMMAP_CODE_ACTIVE)
#error "Nested CanTp memory section"
#endif
#define CANTP_MEMMAP_VAR_ACTIVE
#define CANTP_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(CANTP_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTP_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef CANTP_MEMMAP_VAR_ACTIVE
#error "Unmatched CanTp cleared-variable section"
#endif
#undef CANTP_MEMMAP_VAR_ACTIVE
#undef CANTP_VAR_CLEARED
#elif defined(CANTP_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTP_START_SEC_CODE
#if defined(CANTP_MEMMAP_VAR_ACTIVE) || defined(CANTP_MEMMAP_CODE_ACTIVE)
#error "Nested CanTp memory section"
#endif
#define CANTP_MEMMAP_CODE_ACTIVE
#define CANTP_CODE MEMMAP_CODE(".text")
#elif defined(CANTP_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANTP_STOP_SEC_CODE
#ifndef CANTP_MEMMAP_CODE_ACTIVE
#error "Unmatched CanTp code section"
#endif
#undef CANTP_MEMMAP_CODE_ACTIVE
#undef CANTP_CODE
#else
#error "CanTp_MemMap requires exactly one supported marker"
#endif

#if defined(CANTP_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                 \
    defined(CANTP_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(CANTP_START_SEC_CODE) || \
    defined(CANTP_STOP_SEC_CODE)
#error "CanTp_MemMap requires exactly one supported marker"
#endif
