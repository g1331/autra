/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_MemMap.h
 *  @module    E2E  (BSW / Library)
 *  @brief     Flat controlled x64 mapping: code .text.
 *  @details   Repeated inclusion consumes balanced module markers.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(E2E_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef E2E_START_SEC_CODE
#if defined(E2E_MEMMAP_CODE_ACTIVE)
#error "Nested E2E memory section"
#endif
#define E2E_MEMMAP_CODE_ACTIVE
#define E2E_SEC_CODE MEMMAP_CODE(".text")
#elif defined(E2E_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef E2E_STOP_SEC_CODE
#ifndef E2E_MEMMAP_CODE_ACTIVE
#error "Unmatched E2E code section"
#endif
#undef E2E_MEMMAP_CODE_ACTIVE
#undef E2E_SEC_CODE
#else
#error "E2E_MemMap requires exactly one supported marker"
#endif

#if defined(E2E_START_SEC_CODE) || defined(E2E_STOP_SEC_CODE)
#error "E2E_MemMap requires exactly one supported marker"
#endif
