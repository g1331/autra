/** @file Flat controlled x64 mapping: code .text, cleared state .bss.
 * Repeated inclusion consumes balanced module markers.
 * MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed attributes only.
 */
#include "MemMap_Version.h"
#if defined(DEM_START_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#if defined(DEM_MEMMAP_VAR_ACTIVE) || defined(DEM_MEMMAP_CODE_ACTIVE) ||                           \
    defined(DEM_MEMMAP_CONFIG_ACTIVE)
#error "Nested Dem memory section"
#endif
#define DEM_MEMMAP_VAR_ACTIVE
#define DEM_VAR_CLEARED __attribute__((section(".bss")))
#elif defined(DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#ifndef DEM_MEMMAP_VAR_ACTIVE
#error "Unmatched Dem cleared-variable section"
#endif
#undef DEM_MEMMAP_VAR_ACTIVE
#undef DEM_VAR_CLEARED
#elif defined(DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#if defined(DEM_MEMMAP_CONFIG_ACTIVE) || defined(DEM_MEMMAP_CODE_ACTIVE) ||                        \
    defined(DEM_MEMMAP_VAR_ACTIVE)
#error "Nested Dem memory section"
#endif
#define DEM_MEMMAP_CONFIG_ACTIVE
#define DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED __attribute__((section(".data.rel.ro")))
#elif defined(DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef DEM_MEMMAP_CONFIG_ACTIVE
#error "Unmatched Dem pre-build configuration section"
#endif
#undef DEM_MEMMAP_CONFIG_ACTIVE
#undef DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(DEM_START_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_START_SEC_CODE
#if defined(DEM_MEMMAP_VAR_ACTIVE) || defined(DEM_MEMMAP_CODE_ACTIVE) ||                           \
    defined(DEM_MEMMAP_CONFIG_ACTIVE)
#error "Nested Dem memory section"
#endif
#define DEM_MEMMAP_CODE_ACTIVE
#define DEM_CODE __attribute__((section(".text")))
#elif defined(DEM_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DEM_STOP_SEC_CODE
#ifndef DEM_MEMMAP_CODE_ACTIVE
#error "Unmatched Dem code section"
#endif
#undef DEM_MEMMAP_CODE_ACTIVE
#undef DEM_CODE
#else
#error "Dem_MemMap requires exactly one supported marker"
#endif

#if defined(DEM_START_SEC_VAR_CLEARED_UNSPECIFIED) ||                                              \
    defined(DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined(DEM_START_SEC_CODE) ||                \
    defined(DEM_STOP_SEC_CODE) || defined(DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED) ||       \
    defined(DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#error "Dem_MemMap requires exactly one supported marker"
#endif
