/** @file Independent mapping fixture for static RTE lifecycle declarations. */
#include "MemMap_Version.h"

/* Keep the start/stop protocol on every host, even without a named section. */
#ifndef FIXTURE_RTE_MEMMAP_CODE
#if !defined(_MSC_VER) && !defined(__APPLE__)
#define FIXTURE_RTE_MEMMAP_CODE __attribute__((section(".rte_code")))
#else
#define FIXTURE_RTE_MEMMAP_CODE
#endif
#endif

#if defined(RTE_Rte_START_SEC_CODE)
#undef RTE_Rte_START_SEC_CODE
#ifdef FIXTURE_RTE_MEMMAP_ACTIVE
#error "Nested fixture RTE section"
#endif
#define FIXTURE_RTE_MEMMAP_ACTIVE
#define RTE_Rte_SEC_CODE FIXTURE_RTE_MEMMAP_CODE
#elif defined(RTE_Rte_STOP_SEC_CODE)
#undef RTE_Rte_STOP_SEC_CODE
#ifndef RTE_Rte_SEC_CODE
#error "Unmatched fixture RTE code section"
#endif
#undef RTE_Rte_SEC_CODE
#undef FIXTURE_RTE_MEMMAP_ACTIVE
#elif defined(RTE_Rte_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#undef RTE_Rte_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifdef FIXTURE_RTE_MEMMAP_ACTIVE
#error "Nested fixture RTE section"
#endif
#define FIXTURE_RTE_MEMMAP_ACTIVE
#define RTE_Rte_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#elif defined(RTE_Rte_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED)
#undef RTE_Rte_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#ifndef RTE_Rte_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#error "Unmatched fixture RTE config section"
#endif
#undef RTE_Rte_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#undef FIXTURE_RTE_MEMMAP_ACTIVE
#elif defined(RTE_Dcm_START_SEC_CODE)
#undef RTE_Dcm_START_SEC_CODE
#ifdef FIXTURE_RTE_MEMMAP_ACTIVE
#error "Nested fixture RTE section"
#endif
#define FIXTURE_RTE_MEMMAP_ACTIVE
#define RTE_SEC_CODE FIXTURE_RTE_MEMMAP_CODE
#elif defined(RTE_Dcm_STOP_SEC_CODE)
#undef RTE_Dcm_STOP_SEC_CODE
#ifndef RTE_SEC_CODE
#error "Unmatched fixture RTE mode section"
#endif
#undef RTE_SEC_CODE
#undef FIXTURE_RTE_MEMMAP_ACTIVE
#elif defined(RTE_ECUM_START_SEC_CODE)
#undef RTE_ECUM_START_SEC_CODE
#ifdef FIXTURE_RTE_MEMMAP_ACTIVE
#error "Nested fixture RTE section"
#endif
#define FIXTURE_RTE_MEMMAP_ACTIVE
#define RTE_ECUM_SEC_CODE FIXTURE_RTE_MEMMAP_CODE
#elif defined(RTE_ECUM_STOP_SEC_CODE)
#undef RTE_ECUM_STOP_SEC_CODE
#ifndef RTE_ECUM_SEC_CODE
#error "Unmatched fixture RTE code section"
#endif
#undef RTE_ECUM_SEC_CODE
#undef FIXTURE_RTE_MEMMAP_ACTIVE
#else
#error "Unknown fixture RTE section"
#endif
