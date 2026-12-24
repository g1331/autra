/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanIf_MemMap.h
 *  @module    CanIf  (BSW / Communication)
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
#if defined(CANIF_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANIF_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(CANIF_MEMMAP_VAR_ACTIVE) || defined(CANIF_MEMMAP_CODE_ACTIVE)
#error "Nested CanIf memory section"
#endif
#define CANIF_MEMMAP_VAR_ACTIVE
#define CANIF_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(CANIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef CANIF_MEMMAP_VAR_ACTIVE
#error "Unmatched CanIf cleared-variable section"
#endif
#undef CANIF_MEMMAP_VAR_ACTIVE
#undef CANIF_VAR_CLEARED
#elif defined(CANIF_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANIF_START_SEC_CODE
#if defined(CANIF_MEMMAP_VAR_ACTIVE) || defined(CANIF_MEMMAP_CODE_ACTIVE)
#error "Nested CanIf memory section"
#endif
#define CANIF_MEMMAP_CODE_ACTIVE
#define CANIF_CODE MEMMAP_CODE(".text")
#elif defined(CANIF_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANIF_STOP_SEC_CODE
#ifndef CANIF_MEMMAP_CODE_ACTIVE
#error "Unmatched CanIf code section"
#endif
#undef CANIF_MEMMAP_CODE_ACTIVE
#undef CANIF_CODE
#else
#error "CanIf_MemMap requires exactly one supported marker"
#endif

#if defined(CANIF_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                 \
    defined(CANIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(CANIF_START_SEC_CODE) || \
    defined(CANIF_STOP_SEC_CODE)
#error "CanIf_MemMap requires exactly one supported marker"
#endif
