/** @file Flat controlled x64 mapping: code .text.
 * Repeated inclusion consumes balanced module markers.
 * MR12 DIR 4.10 VIOLATION: Process each required pair; guard fixed attributes only.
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
#define CRC_CODE MEMMAP_CODE(".text")
#elif defined(CRC_STOP_SEC_CODE)
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef CRC_STOP_SEC_CODE
#ifndef CRC_MEMMAP_CODE_ACTIVE
#error "Unmatched Crc code section"
#endif
#undef CRC_MEMMAP_CODE_ACTIVE
#undef CRC_CODE
#else
#error "Crc_MemMap requires exactly one supported marker"
#endif

#if defined(CRC_START_SEC_CODE) || defined(CRC_STOP_SEC_CODE)
#error "Crc_MemMap requires exactly one supported marker"
#endif
