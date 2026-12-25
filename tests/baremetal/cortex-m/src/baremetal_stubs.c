/** @file Minimal bare-metal Cortex-M probe stubs (freestanding mem*, Det, Fls RAM, static configs, tick Os). */
#include "cortex_m_port.h"

#include "Det_Platform.h"
#include "Dio.h"
#include "Fls_HostSector.h"
#include "MemIf.h"
#include "NvM.h"
#include "Os.h"

#include <stddef.h>
#include <stdint.h>
#include <string.h>

/* Freestanding memory primitives keep the bare-metal ELF free of libc/newlib heap & stdio bloat. */
void *
memcpy(void *dst, const void *src, size_t n)
{
    uint8       *d = (uint8 *)dst;
    const uint8 *s = (const uint8 *)src;
    for (size_t idx = 0U; idx < n; ++idx)
    {
        d[idx] = s[idx];
    }
    return dst;
}

void *
memmove(void *dst, const void *src, size_t n)
{
    uint8          *d        = (uint8 *)dst;
    const uint8    *s        = (const uint8 *)src;
    const uintptr_t dst_addr = (uintptr_t)d;
    const uintptr_t src_addr = (uintptr_t)s;

    if ((dst_addr < src_addr) || (dst_addr >= (src_addr + (uintptr_t)n)))
    {
        for (size_t idx = 0U; idx < n; ++idx)
        {
            d[idx] = s[idx];
        }
    }
    else if (dst_addr > src_addr)
    {
        for (size_t rem = n; rem > 0U; --rem)
        {
            d[rem - 1U] = s[rem - 1U];
        }
    }
    else
    {
        /* Identity copy (dst == src): no byte movement required. */
    }
    return dst;
}

void *
memset(void *dst, int value, size_t n)
{
    uint8      *d    = (uint8 *)dst;
    const uint8 byte = (uint8)value;
    for (size_t idx = 0U; idx < n; ++idx)
    {
        d[idx] = byte;
    }
    return dst;
}

int
memcmp(const void *lhs, const void *rhs, size_t n)
{
    const uint8 *a = (const uint8 *)lhs;
    const uint8 *b = (const uint8 *)rhs;
    for (size_t idx = 0U; idx < n; ++idx)
    {
        if (a[idx] != b[idx])
        {
            return (a[idx] < b[idx]) ? -1 : 1;
        }
    }
    return 0;
}

/* DET platform hooks (runtime/bsw/diag/Det/src/Det_Platform.h). */
static boolean det_in_report = FALSE;

#define DET_START_SEC_CODE
#include "Det_MemMap.h"

DET_CODE boolean
Det_PlatformEnterDevelopmentReport(void)
{
    if (det_in_report == TRUE)
    {
        return FALSE;
    }
    det_in_report = TRUE;
    return TRUE;
}

DET_CODE void
Det_PlatformHalt(void)
{
    CortexM_UartPuts("PROBE_FAULT DET_HALT\n");
    CortexM_SemihostingExit(1U);
}

#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"

/* Pure RAM-mirror Fls backend stub (zero host filesystem / POSIX stdio dependency). */
Std_ReturnType
Fls_HostSectorOpen(const Fls_StorageType *storage, uint32 size)
{
    if ((storage == NULL_PTR) || (storage->image == NULL_PTR))
    {
        return E_NOT_OK;
    }
    (void)memset(storage->image, (int)FLS_HOST_ERASED, (size_t)size);
    return E_OK;
}

Fls_HostResultType
Fls_HostSectorCommit(const Fls_StorageType *storage, uint32 offset, const uint8 *source, uint32 length)
{
    if ((storage == NULL_PTR) || (storage->image == NULL_PTR))
    {
        return FLS_HOST_MEDIA_FAILED;
    }
    if (source == NULL_PTR)
    {
        (void)memset(&storage->image[offset], (int)FLS_HOST_ERASED, (size_t)length);
    }
    else
    {
        (void)memcpy(&storage->image[offset], source, (size_t)length);
    }
    return FLS_HOST_COMMITTED;
}

/* Minimal pre-compile Dio configuration stub for standalone bare-metal probe linkage. */
#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ConfigType
    Dio_Config = {NULL_PTR, 0u, NULL_PTR, 0u, FALSE, FALSE, FALSE};
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

/* Minimal pre-compile MemIf configuration stub for standalone bare-metal probe linkage. */
#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
const MEMIF_CONFIG_DATA_PREBUILD_UNSPECIFIED MemIf_ConfigType MemIf_Config = {NULL_PTR, 0u, FALSE};
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

/* Minimal pre-compile NvM configuration stub for standalone bare-metal probe linkage. */
#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED NvM_ConfigType
    NvM_Config = {NULL_PTR, 0u, NULL_PTR, 0u, TRUE, FALSE, NULL_PTR, {NULL_PTR, 0u, 0u, 0u, 0u}};
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"

/* Probe-local OS event/counter primitives; interrupt & ShutdownOS services come from runtime/ports/cortex-m/. */
#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP StatusType
SetEvent(TaskType TaskID, EventMaskType Mask)
{
    (void)TaskID;
    (void)Mask;
    return E_OK;
}

OS_MEMMAP StatusType
GetCounterValue(CounterType CounterID, TickRefType Value)
{
    (void)CounterID;
    if (Value == NULL_PTR)
    {
        return E_NOT_OK;
    }
    *Value = (TickType)CortexM_GetSysTickCount();
    return E_OK;
}

OS_MEMMAP StatusType
GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue)
{
    (void)CounterID;
    if ((Value == NULL_PTR) || (ElapsedValue == NULL_PTR))
    {
        return E_NOT_OK;
    }
    const TickType now = (TickType)CortexM_GetSysTickCount();
    *ElapsedValue      = now - *Value;
    *Value             = now;
    return E_OK;
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
