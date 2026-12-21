/** @file Flat controlled x64 mapping: code .text.
 * Repeated inclusion consumes balanced module markers.
 * MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed attributes only.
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
#define E2E_CODE MEMMAP_CODE(".text")
#elif defined(E2E_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef E2E_STOP_SEC_CODE
#ifndef E2E_MEMMAP_CODE_ACTIVE
#error "Unmatched E2E code section"
#endif
#undef E2E_MEMMAP_CODE_ACTIVE
#undef E2E_CODE
#else
#error "E2E_MemMap requires exactly one supported marker"
#endif

#if defined(E2E_START_SEC_CODE) || defined(E2E_STOP_SEC_CODE)
#error "E2E_MemMap requires exactly one supported marker"
#endif
