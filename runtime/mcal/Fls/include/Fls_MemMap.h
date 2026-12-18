/** @file Repeated section protocol for controlled GCC/Clang/MSVC targets.
 * Explicit .text/.bss/.rodata mapping; no MCU linker placement is implied.
 * MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed attributes only.
 */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"
#if (                                                          \
    defined(FLS_START_SEC_CODE) + defined(FLS_STOP_SEC_CODE) + \
    defined(FLS_START_SEC_VAR_CLEARED_UNSPECIFIED) +           \
    defined(FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED) +            \
    defined(FLS_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) +  \
    defined(FLS_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)) != 1
#error "Fls_MemMap requires exactly one supported marker"
#else
#if defined(FLS_START_SEC_CODE)
#if defined(FLS_MEMMAP_OPEN)
#error "Nested FLS section"
#endif
#define FLS_MEMMAP_OPEN
#define FLS_MEMMAP_CODE_OPEN
#define FLS_CODE MEMMAP_CODE(".text")
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_START_SEC_CODE
#elif defined(FLS_STOP_SEC_CODE)
#if !defined(FLS_MEMMAP_CODE_OPEN)
#error "FLS CODE stop without matching start"
#endif
#undef FLS_MEMMAP_CODE_OPEN
#undef FLS_MEMMAP_OPEN
#undef FLS_CODE
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_STOP_SEC_CODE
#elif defined(FLS_START_SEC_VAR_CLEARED_UNSPECIFIED)
#if defined(FLS_MEMMAP_OPEN)
#error "Nested FLS section"
#endif
#define FLS_MEMMAP_OPEN
#define FLS_MEMMAP_VAR_OPEN
#define FLS_VAR_CLEARED MEMMAP_DATA(".bss")
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_START_SEC_VAR_CLEARED_UNSPECIFIED
#elif defined(FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
#if !defined(FLS_MEMMAP_VAR_OPEN)
#error "FLS VAR stop without matching start"
#endif
#undef FLS_MEMMAP_VAR_OPEN
#undef FLS_MEMMAP_OPEN
#undef FLS_VAR_CLEARED
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#elif defined(FLS_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#if defined(FLS_MEMMAP_OPEN)
#error "Nested FLS section"
#endif
#define FLS_MEMMAP_OPEN
#define FLS_MEMMAP_CONFIG_OPEN
#define FLS_CONFIG_DATA_PREBUILD_UNSPECIFIED MEMMAP_CONST(".data.rel.ro")
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(FLS_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#if !defined(FLS_MEMMAP_CONFIG_OPEN)
#error "FLS CONFIG stop without matching start"
#endif
#undef FLS_MEMMAP_CONFIG_OPEN
#undef FLS_MEMMAP_OPEN
#undef FLS_CONFIG_DATA_PREBUILD_UNSPECIFIED
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef FLS_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#endif
#endif
