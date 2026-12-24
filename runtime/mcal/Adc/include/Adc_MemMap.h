/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc_MemMap.h
 *  @module    Adc  (MCAL)
 *  @brief     Flat controlled mapping for Adc: code .text, cleared state .bss,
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
#if defined(ADC_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(ADC_MEMMAP_VAR_ACTIVE) || defined(ADC_MEMMAP_CODE_ACTIVE) || \
    defined(ADC_MEMMAP_CONFIG_ACTIVE)
#error "Nested Adc memory section"
#endif
#define ADC_MEMMAP_VAR_ACTIVE
#define ADC_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef ADC_MEMMAP_VAR_ACTIVE
#error "Unmatched Adc cleared-variable section"
#endif
#undef ADC_MEMMAP_VAR_ACTIVE
#undef ADC_VAR_CLEARED
#elif defined(ADC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(ADC_MEMMAP_CONFIG_ACTIVE) || defined(ADC_MEMMAP_CODE_ACTIVE) || \
    defined(ADC_MEMMAP_VAR_ACTIVE)
#error "Nested Adc memory section"
#endif
#define ADC_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(push, ".rdata"))
#define ADC_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
#elif defined(ADC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef ADC_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Adc pre-build configuration section"
#endif
#undef ADC_MEMMAP_CONFIG_ACTIVE
MEMMAP_MSVC_PRAGMA(const_seg(pop))
#undef ADC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(ADC_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_START_SEC_CODE
#if defined(ADC_MEMMAP_VAR_ACTIVE) || defined(ADC_MEMMAP_CODE_ACTIVE) || \
    defined(ADC_MEMMAP_CONFIG_ACTIVE)
#error "Nested Adc memory section"
#endif
#define ADC_MEMMAP_CODE_ACTIVE
#define ADC_CODE MEMMAP_CODE(".text")
#elif defined(ADC_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef ADC_STOP_SEC_CODE
#ifndef ADC_MEMMAP_CODE_ACTIVE
#error "Unmatched Adc code section"
#endif
#undef ADC_MEMMAP_CODE_ACTIVE
#undef ADC_CODE
#else
#error "Adc_MemMap requires exactly one supported marker"
#endif

#if defined(ADC_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                        \
    defined(ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(ADC_START_SEC_CODE) ||          \
    defined(ADC_STOP_SEC_CODE) || defined(ADC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) || \
    defined(ADC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Adc_MemMap requires exactly one supported marker"
#endif
