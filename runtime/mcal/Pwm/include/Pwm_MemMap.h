/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm_MemMap.h
 *  @module    Pwm  (MCAL)
 *  @brief     Flat controlled mapping for Pwm: code .text, cleared state .bss,
 *             config .data.rel.ro. Repeated inclusion consumes balanced module
 *             markers.
 *  @details   MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed
 *             attributes only.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(PWM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(PWM_MEMMAP_VAR_ACTIVE) || defined(PWM_MEMMAP_CODE_ACTIVE) || \
    defined(PWM_MEMMAP_CONFIG_ACTIVE)
#error "Nested Pwm memory section"
#endif
#define PWM_MEMMAP_VAR_ACTIVE
#define PWM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef PWM_MEMMAP_VAR_ACTIVE
#error "Unmatched Pwm cleared-variable section"
#endif
#undef PWM_MEMMAP_VAR_ACTIVE
#undef PWM_VAR_CLEARED
#elif defined(PWM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(PWM_MEMMAP_CONFIG_ACTIVE) || defined(PWM_MEMMAP_CODE_ACTIVE) || \
    defined(PWM_MEMMAP_VAR_ACTIVE)
#error "Nested Pwm memory section"
#endif
#define PWM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define PWM_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(PWM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef PWM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Pwm pre-build configuration section"
#endif
#undef PWM_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef PWM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(PWM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_START_SEC_CODE
#if defined(PWM_MEMMAP_VAR_ACTIVE) || defined(PWM_MEMMAP_CODE_ACTIVE) || \
    defined(PWM_MEMMAP_CONFIG_ACTIVE)
#error "Nested Pwm memory section"
#endif
#define PWM_MEMMAP_CODE_ACTIVE
#define PWM_CODE MEMMAP_CODE(".text")
#elif defined(PWM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef PWM_STOP_SEC_CODE
#ifndef PWM_MEMMAP_CODE_ACTIVE
#error "Unmatched Pwm code section"
#endif
#undef PWM_MEMMAP_CODE_ACTIVE
#undef PWM_CODE
#else
#error "Pwm_MemMap requires exactly one supported marker"
#endif

#if defined(PWM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(PWM_START_SEC_CODE) ||          \
    defined(PWM_STOP_SEC_CODE) || defined(PWM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(PWM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Pwm_MemMap requires exactly one supported marker"
#endif
