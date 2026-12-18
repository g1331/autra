/** @file Minimal bare-metal Cortex-M target stubs (freestanding mem*, Det, Fls RAM, SchM, Os). */
#include "cortex_m_port.h"

#include "Det_Platform.h"
#include "Dio.h"
#include "Fls_HostSector.h"
#include "MemIf.h"
#include "NvM.h"
#include "Os.h"

#include <stddef.h>
#include <string.h>

/* Freestanding memory primitives keep the bare-metal ELF free of libc/newlib heap & stdio bloat. */
void *memcpy(void *dst, const void *src, size_t n)
{
    uint8 *d = (uint8 *)dst;
    const uint8 *s = (const uint8 *)src;
    for (size_t idx = 0U; idx < n; ++idx) {
        d[idx] = s[idx];
    }
    return dst;
}

void *memset(void *dst, int value, size_t n)
{
    uint8 *d = (uint8 *)dst;
    const uint8 byte = (uint8)value;
    for (size_t idx = 0U; idx < n; ++idx) {
        d[idx] = byte;
    }
    return dst;
}

int memcmp(const void *lhs, const void *rhs, size_t n)
{
    const uint8 *a = (const uint8 *)lhs;
    const uint8 *b = (const uint8 *)rhs;
    for (size_t idx = 0U; idx < n; ++idx) {
        if (a[idx] != b[idx]) {
            return (a[idx] < b[idx]) ? -1 : 1;
        }
    }
    return 0;
}

/* DET platform hooks (runtime/bsw/diag/Det/src/Det_Platform.h). */
static boolean det_in_report = FALSE;

#define DET_START_SEC_CODE
#include "Det_MemMap.h"

DET_CODE boolean Det_PlatformEnterDevelopmentReport(void)
{
    if (det_in_report == TRUE) {
        return FALSE;
    }
    det_in_report = TRUE;
    return TRUE;
}

DET_CODE void Det_PlatformHalt(void)
{
    CortexM_UartPuts("PROBE_FAULT DET_HALT\n");
    CortexM_SemihostingExit(1U);
}

#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"

/* Pure RAM-mirror Fls backend stub (zero host filesystem / POSIX stdio dependency). */
Std_ReturnType Fls_HostSectorOpen(const Fls_StorageType *storage, uint32 size)
{
    if ((storage == NULL_PTR) || (storage->image == NULL_PTR)) {
        return E_NOT_OK;
    }
    (void)memset(storage->image, (int)FLS_HOST_ERASED, (size_t)size);
    return E_OK;
}

Fls_HostResultType Fls_HostSectorCommit(
    const Fls_StorageType *storage,
    uint32 offset,
    const uint8 *source,
    uint32 length)
{
    if ((storage == NULL_PTR) || (storage->image == NULL_PTR)) {
        return FLS_HOST_MEDIA_FAILED;
    }
    if (source == NULL_PTR) {
        (void)memset(&storage->image[offset], (int)FLS_HOST_ERASED, (size_t)length);
    } else {
        (void)memcpy(&storage->image[offset], source, (size_t)length);
    }
    return FLS_HOST_COMMITTED;
}

/* Bare-metal BASEPRI-backed SchM exclusive area hooks. */
void SchM_Enter_Det_DET_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Det_DET_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Com_COM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Com_COM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Can_CAN_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Can_CAN_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_CanIf_CANIF_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_CanIf_CANIF_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_PduR_PDUR_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_PduR_PDUR_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_BswM_BSWM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_BswM_BSWM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_ComM_COMM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_ComM_COMM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_CanSM_CANSM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_CanSM_CANSM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Fls_FLS_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Fls_FLS_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Gpt_GPT_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Gpt_GPT_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_EcuM_ECUM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_EcuM_ECUM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_WdgM_WDGM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_WdgM_WDGM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Wdg_WDG_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Wdg_WDG_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_CanTrcv_CANTRCV_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_CanTrcv_CANTRCV_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Dio_DIO_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Dio_DIO_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Adc_ADC_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Adc_ADC_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Pwm_PWM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Pwm_PWM_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_IoHwAb_IOHWAB_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_IoHwAb_IOHWAB_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_Lin_LIN_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Lin_LIN_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_LinTrcv_LINTRCV_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_LinTrcv_LINTRCV_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_LinIf_LINIF_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_LinIf_LINIF_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_LinSM_LINSM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_LinSM_LINSM_STATE(void) { CortexM_SchMExit(); }

/* Minimal pre-compile Dio configuration stub for standalone bare-metal probe linkage. */
#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
const DIO_CONFIG_DATA_PREBUILD_UNSPECIFIED Dio_ConfigType
    Dio_Config = {NULL_PTR, 0u, NULL_PTR, 0u, FALSE, FALSE, FALSE};
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

void SchM_Enter_Fee_FEE_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_Fee_FEE_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_MemAcc_MEMACC_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_MemAcc_MEMACC_STATE(void) { CortexM_SchMExit(); }

void SchM_Enter_NvM_NVM_STATE(void) { CortexM_SchMEnter(); }

void SchM_Exit_NvM_NVM_STATE(void) { CortexM_SchMExit(); }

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

/* Minimal bare-metal OS primitives implementing tests/baremetal/cortex-m/include/Os.h. */
#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP StatusType SetEvent(TaskType TaskID, EventMaskType Mask)
{
    (void)TaskID;
    (void)Mask;
    return E_OK;
}

OS_MEMMAP void SuspendAllInterrupts(void) { CortexM_SchMEnter(); }

OS_MEMMAP void ResumeAllInterrupts(void) { CortexM_SchMExit(); }

OS_MEMMAP StatusType GetCounterValue(CounterType CounterID, TickRefType Value)
{
    (void)CounterID;
    if (Value == NULL_PTR) {
        return E_NOT_OK;
    }
    *Value = (TickType)CortexM_GetSysTickCount();
    return E_OK;
}

OS_MEMMAP StatusType
GetElapsedValue(CounterType CounterID, TickRefType Value, TickRefType ElapsedValue)
{
    (void)CounterID;
    if ((Value == NULL_PTR) || (ElapsedValue == NULL_PTR)) {
        return E_NOT_OK;
    }
    const TickType now = (TickType)CortexM_GetSysTickCount();
    *ElapsedValue = now - *Value;
    *Value = now;
    return E_OK;
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
