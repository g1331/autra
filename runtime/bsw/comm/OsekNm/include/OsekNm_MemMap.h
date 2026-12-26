/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      OsekNm_MemMap.h
 *  @module    OsekNm  (BSW / Communication)
 *  @brief     Flat controlled x64 mapping: code .text, cleared state .bss.
 *  @details   Repeated inclusion consumes balanced module markers for the
 *             OSEK/VDX Direct NM 2.5.3 (ISO 17356-5) runtime. Native host TLS
 *             remains in the toolchain's TLS sections. This mapping makes no
 *             MCU placement claim.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(OSEKNM_MEMMAP_VAR_ACTIVE) || defined(OSEKNM_MEMMAP_CODE_ACTIVE)
#error "Nested OsekNm memory section"
#endif
#define OSEKNM_MEMMAP_VAR_ACTIVE
#define OSEKNM_SEC_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef OSEKNM_MEMMAP_VAR_ACTIVE
#error "Unmatched OsekNm cleared-variable section"
#endif
#undef OSEKNM_MEMMAP_VAR_ACTIVE
#undef OSEKNM_SEC_VAR_CLEARED
#elif defined(OSEKNM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef OSEKNM_START_SEC_CODE
#if defined(OSEKNM_MEMMAP_VAR_ACTIVE) || defined(OSEKNM_MEMMAP_CODE_ACTIVE)
#error "Nested OsekNm memory section"
#endif
#define OSEKNM_MEMMAP_CODE_ACTIVE
#define OSEKNM_SEC_CODE MEMMAP_CODE(".text")
#elif defined(OSEKNM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef OSEKNM_STOP_SEC_CODE
#ifndef OSEKNM_MEMMAP_CODE_ACTIVE
#error "Unmatched OsekNm code section"
#endif
#undef OSEKNM_MEMMAP_CODE_ACTIVE
#undef OSEKNM_SEC_CODE
#else
#error "OsekNm_MemMap requires exactly one supported marker"
#endif

#if defined(OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined(OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || \
    defined(OSEKNM_START_SEC_CODE) || defined(OSEKNM_STOP_SEC_CODE)
#error "OsekNm_MemMap requires exactly one supported marker"
#endif
