/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_MemMap.h
 *  @module    Crc  (BSW / Memory)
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
#if defined(CRC_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CRC_START_SEC_CODE
#if defined(CRC_MEMMAP_CODE_ACTIVE)
#error "Nested Crc memory section"
#endif
#define CRC_MEMMAP_CODE_ACTIVE
#define CRC_SEC_CODE MEMMAP_CODE(".text")
#elif defined(CRC_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CRC_STOP_SEC_CODE
#ifndef CRC_MEMMAP_CODE_ACTIVE
#error "Unmatched Crc code section"
#endif
#undef CRC_MEMMAP_CODE_ACTIVE
#undef CRC_SEC_CODE
#else
#error "Crc_MemMap requires exactly one supported marker"
#endif

#if defined(CRC_START_SEC_CODE) || defined(CRC_STOP_SEC_CODE)
#error "Crc_MemMap requires exactly one supported marker"
#endif
