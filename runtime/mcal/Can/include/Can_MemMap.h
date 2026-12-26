/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_MemMap.h
 *  @module    Can  (MCAL)
 *  @brief     Repeated section protocol for controlled GCC PE/ELF targets.
 *  @details   Explicit .text/.bss mapping; no MCU linker placement is implied.
 *             MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if (                                                                                                           \
    defined(CAN_START_SEC_CODE) + defined(CAN_STOP_SEC_CODE) + defined(CAN_START_SEC_VAR_CLEARED_UNSPECIFIED) + \
    defined(CAN_STOP_SEC_VAR_CLEARED_UNSPECIFIED)) != 1
#error "Can_MemMap requires exactly one supported marker"
#else
#if defined(CAN_START_SEC_CODE)
#if defined(CAN_MEMMAP_OPEN)
#error "Nested CAN section"
#endif
#define CAN_MEMMAP_OPEN
#define CAN_MEMMAP_CODE_OPEN
#define CAN_SEC_CODE MEMMAP_CODE(".text")
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CAN_START_SEC_CODE
#elif defined(CAN_STOP_SEC_CODE)
#if !defined(CAN_MEMMAP_CODE_OPEN)
#error "CAN CODE stop without matching start"
#endif
#undef CAN_MEMMAP_CODE_OPEN
#undef CAN_MEMMAP_OPEN
#undef CAN_SEC_CODE
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CAN_STOP_SEC_CODE
#elif defined(CAN_START_SEC_VAR_CLEARED_UNSPECIFIED)
#if defined(CAN_MEMMAP_OPEN)
#error "Nested CAN section"
#endif
#define CAN_MEMMAP_OPEN
#define CAN_MEMMAP_VAR_OPEN
#define CAN_SEC_VAR_CLEARED MEMMAP_DATA(".bss")
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CAN_START_SEC_VAR_CLEARED_UNSPECIFIED
#elif defined(CAN_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
#if !defined(CAN_MEMMAP_VAR_OPEN)
#error "CAN VAR stop without matching start"
#endif
#undef CAN_MEMMAP_VAR_OPEN
#undef CAN_MEMMAP_OPEN
#undef CAN_SEC_VAR_CLEARED
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CAN_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#endif
#endif
