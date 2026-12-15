/** @file Nm dispatches selected CAN channels between ComM and CanNm.
 * Init publishes the immutable channel configuration before requests begin.
 */

/* === Includes =========================================================== */
#include "Nm.h"
#include "Ecu_ProfileConfig.h"
#include "CanNm.h"
#include "ComM_Nm.h"
#include "Det.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Nm.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Nm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> CanNm.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> CanNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMM_AR_RELEASE_MAJOR_VERSION) || !defined(COMM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> ComM_Nm.h: missing AUTOSAR release"
#elif (COMM_AR_RELEASE_MAJOR_VERSION != 4U) || (COMM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> ComM_Nm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Det.h: incompatible AUTOSAR release"
#endif

/* === Private Macros ===================================================== */
#define NM_SID_INIT          0x00u
#define NM_SID_PASSIVE_START 0x01u
#define NM_SID_REQUEST       0x02u
#define NM_SID_RELEASE       0x03u
#define NM_SID_GET_STATE     0x0eu
#define NM_SID_NETWORK_START 0x11u
#define NM_SID_NETWORK       0x12u
#define NM_SID_PREPARE       0x13u
#define NM_SID_SLEEP         0x14u
#define NM_SID_TX_TIMEOUT    0x1bu
#define NM_E_UNINIT          0x00u
#define NM_E_INVALID_CHANNEL 0x01u
#define NM_E_PARAM_POINTER   0x02u
#define NM_E_TX_TIMEOUT      0x80u

/* === Private Data ======================================================= */
#define NM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Nm_MemMap.h"
static NM_VAR_CLEARED const Nm_ConfigType *nm_config; /**< Written only during Init. */
#define NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Nm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Nm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Nm_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE boolean Nm_Check(NetworkHandleType network, uint8 service)
{
    boolean valid = FALSE;
    if (nm_config == NULL_PTR) {
        (void)Det_ReportError(NM_MODULE_ID, 0u, service, NM_E_UNINIT);
    } else {
        for (uint16 i = 0u; i < nm_config->channel_count; ++i) {
            if (nm_config->channels[i] == network) {
                valid = TRUE;
                break;
            }
        }
        if (!valid) {
            (void)Det_ReportError(NM_MODULE_ID, 0u, service, NM_E_INVALID_CHANNEL);
        }
    }
    return valid;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_CODE void Nm_Init(const Nm_ConfigType *ConfigPtr)
{
    if (ConfigPtr == NULL_PTR) {
        (void)Det_ReportError(NM_MODULE_ID, 0u, NM_SID_INIT, NM_E_PARAM_POINTER);
    } else {
        nm_config = ConfigPtr;
    }
}

NM_CODE Std_ReturnType Nm_PassiveStartUp(NetworkHandleType NetworkHandle)
{
    return Nm_Check(NetworkHandle, NM_SID_PASSIVE_START) ? CanNm_PassiveStartUp(NetworkHandle)
                                                         : E_NOT_OK;
}

NM_CODE Std_ReturnType Nm_NetworkRequest(NetworkHandleType NetworkHandle)
{
    return Nm_Check(NetworkHandle, NM_SID_REQUEST) ? CanNm_NetworkRequest(NetworkHandle) : E_NOT_OK;
}

NM_CODE Std_ReturnType Nm_NetworkRelease(NetworkHandleType NetworkHandle)
{
    return Nm_Check(NetworkHandle, NM_SID_RELEASE) ? CanNm_NetworkRelease(NetworkHandle) : E_NOT_OK;
}

NM_CODE Std_ReturnType
Nm_GetState(NetworkHandleType nmNetworkHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (Nm_Check(nmNetworkHandle, NM_SID_GET_STATE)) {
        if ((nmStatePtr == NULL_PTR) || (nmModePtr == NULL_PTR)) {
            (void)Det_ReportError(NM_MODULE_ID, 0u, NM_SID_GET_STATE, NM_E_PARAM_POINTER);
        } else {
            status = CanNm_GetState(nmNetworkHandle, nmStatePtr, nmModePtr);
        }
    }
    return status;
}

NM_CODE void Nm_NetworkStartIndication(NetworkHandleType nmNetworkHandle)
{
    if (Nm_Check(nmNetworkHandle, NM_SID_NETWORK_START)) {
        ComM_Nm_NetworkStartIndication(nmNetworkHandle);
    }
}

NM_CODE void Nm_NetworkMode(NetworkHandleType nmNetworkHandle)
{
    if (Nm_Check(nmNetworkHandle, NM_SID_NETWORK)) {
        ComM_Nm_NetworkMode(nmNetworkHandle);
    }
}

NM_CODE void Nm_PrepareBusSleepMode(NetworkHandleType nmNetworkHandle)
{
    if (Nm_Check(nmNetworkHandle, NM_SID_PREPARE)) {
        ComM_Nm_PrepareBusSleepMode(nmNetworkHandle);
    }
}

NM_CODE void Nm_BusSleepMode(NetworkHandleType nmNetworkHandle)
{
    if (Nm_Check(nmNetworkHandle, NM_SID_SLEEP)) {
        ComM_Nm_BusSleepMode(nmNetworkHandle);
    }
}

NM_CODE void Nm_TxTimeoutException(NetworkHandleType nmNetworkHandle)
{
    if (Nm_Check(nmNetworkHandle, NM_SID_TX_TIMEOUT)) {
        (void)Det_ReportRuntimeError(NM_MODULE_ID, 0u, NM_SID_TX_TIMEOUT, NM_E_TX_TIMEOUT);
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_CODE Std_ReturnType Nm_DisableCommunication(NetworkHandleType NetworkHandle)
{
    return Nm_Check(NetworkHandle, 0x04u) ? CanNm_DisableCommunication(NetworkHandle) : E_NOT_OK;
}

NM_CODE Std_ReturnType Nm_EnableCommunication(NetworkHandleType NetworkHandle)
{
    return Nm_Check(NetworkHandle, 0x05u) ? CanNm_EnableCommunication(NetworkHandle) : E_NOT_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
