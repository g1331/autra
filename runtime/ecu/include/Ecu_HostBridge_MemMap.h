/** @file Code mapping for the host-only batch bridge in the native .text section. */
#include "MemMap_Compiler.h"
#include "MemMap_Version.h"

#if (defined(ECU_HOSTBRIDGE_START_SEC_CODE) + defined(ECU_HOSTBRIDGE_STOP_SEC_CODE)) != 1
#error "Ecu_HostBridge_MemMap requires exactly one code marker"
#endif
#if defined(ECU_HOSTBRIDGE_START_SEC_CODE)
#undef ECU_HOSTBRIDGE_START_SEC_CODE
#ifdef ECU_HOSTBRIDGE_CODE
#error "Nested Ecu_HostBridge code section"
#endif
#define ECU_HOSTBRIDGE_CODE MEMMAP_CODE(".text")
#elif defined(ECU_HOSTBRIDGE_STOP_SEC_CODE)
#undef ECU_HOSTBRIDGE_STOP_SEC_CODE
#ifndef ECU_HOSTBRIDGE_CODE
#error "Unmatched Ecu_HostBridge code section"
#endif
#undef ECU_HOSTBRIDGE_CODE
#endif
