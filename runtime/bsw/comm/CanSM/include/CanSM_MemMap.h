/** @file Flat controlled x64 mapping: code .text, cleared state .bss.
 * Repeated inclusion consumes balanced module markers. Native host TLS remains
 * in the toolchain's TLS sections. This mapping makes no MCU placement claim.
 * MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed attributes only.
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if defined(CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(CANSM_MEMMAP_VAR_ACTIVE) || defined(CANSM_MEMMAP_CODE_ACTIVE)
#error "Nested CanSM memory section"
#endif
#define CANSM_MEMMAP_VAR_ACTIVE
#define CANSM_VAR_CLEARED MEMMAP_DATA(".bss")
#elif defined(CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef CANSM_MEMMAP_VAR_ACTIVE
#error "Unmatched CanSM cleared-variable section"
#endif
#undef CANSM_MEMMAP_VAR_ACTIVE
#undef CANSM_VAR_CLEARED
#elif defined(CANSM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANSM_START_SEC_CODE
#if defined(CANSM_MEMMAP_VAR_ACTIVE) || defined(CANSM_MEMMAP_CODE_ACTIVE)
#error "Nested CanSM memory section"
#endif
#define CANSM_MEMMAP_CODE_ACTIVE
#define CANSM_CODE MEMMAP_CODE(".text")
#elif defined(CANSM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CANSM_STOP_SEC_CODE
#ifndef CANSM_MEMMAP_CODE_ACTIVE
#error "Unmatched CanSM code section"
#endif
#undef CANSM_MEMMAP_CODE_ACTIVE
#undef CANSM_CODE
#else
#error "CanSM_MemMap requires exactly one supported marker"
#endif

#if defined(CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                 \
    defined(CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(CANSM_START_SEC_CODE) || \
    defined(CANSM_STOP_SEC_CODE)
#error "CanSM_MemMap requires exactly one supported marker"
#endif
