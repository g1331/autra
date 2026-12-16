/** @file Nm dispatches selected CAN channels between ComM and CanNm.
 * Init publishes the immutable channel configuration before requests begin.
 */

/* === Includes =========================================================== */
#include "Nm.h"
#include "Ecu_ProfileConfig.h"
#include "CanNm.h"
#include "ComM_Nm.h"
#include "Nm_Cfg.h"
#if (NM_DEV_ERROR_DETECT == STD_ON)
#include "Det.h"
#endif

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Nm.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Nm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Nm_Cfg.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Nm_Cfg.h: incompatible AUTOSAR release"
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
#if (NM_DEV_ERROR_DETECT == STD_ON)
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Det.h: incompatible AUTOSAR release"
#endif
#endif

/* === Private Macros ===================================================== */
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define NM_SID_DISABLE 0x04u
#define NM_SID_ENABLE  0x05u
#endif
#define NM_SID_PDU           0x08u
#define NM_SID_REPEAT        0x09u
#define NM_SID_NODE          0x0au
#define NM_SID_LOCAL_NODE    0x0bu
#define NM_SID_PASSIVE_START 0x01u
#define NM_SID_REQUEST       0x02u
#define NM_SID_RELEASE       0x03u
#define NM_SID_GET_STATE     0x0eu
#define NM_SID_NETWORK_START 0x11u
#define NM_SID_NETWORK       0x12u
#define NM_SID_PREPARE       0x13u
#define NM_SID_SLEEP         0x14u
#define NM_SID_TX_TIMEOUT    0x1bu
#define NM_VALID             0xffu
#define NM_E_UNINIT          0x00u
#define NM_E_INVALID_CHANNEL 0x01u
#define NM_E_PARAM_POINTER   0x02u
#if (NM_DEV_ERROR_DETECT == STD_ON)
#define NM_E_TX_TIMEOUT 0x80u
#endif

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
static NM_CODE const Nm_ChannelConfigType *Nm_Find(NetworkHandleType network)
{
    const Nm_ChannelConfigType *channel = NULL_PTR;
    if (nm_config != NULL_PTR) {
        for (uint16 i = 0u; i < nm_config->channel_count; ++i) {
            if (nm_config->channels[i].network == network) {
                channel = &nm_config->channels[i];
                break;
            }
        }
    }
    return channel;
}

static NM_CODE uint8 Nm_Check(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    const uint8 service = invocation->service;
    const boolean active =
        (service == NM_SID_REQUEST) || (service == NM_SID_RELEASE) || (service == NM_SID_REPEAT);
    const boolean read =
        (service == NM_SID_PDU) || (service == NM_SID_NODE) || (service == NM_SID_LOCAL_NODE);
    uint8 error = NM_VALID;
    if ((channel == NULL_PTR) || (channel->passive && active)) {
        error = (nm_config == NULL_PTR) ? NM_E_UNINIT : NM_E_INVALID_CHANNEL;
    } else if (
        (read && (invocation->data == NULL_PTR)) ||
        ((service == NM_SID_GET_STATE) &&
         ((invocation->state == NULL_PTR) || (invocation->mode == NULL_PTR)))) {
        error = NM_E_PARAM_POINTER;
    } else {
        /* Valid channel and outputs. */
    }
    return error;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#if (NM_DEV_ERROR_DETECT == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE boolean Nm_Valid(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    const uint8 error = Nm_Check(invocation, channel);
    if (error != NM_VALID) {
        (void)Det_ReportError(NM_MODULE_ID, 0u, invocation->service, error);
    }
    return error == NM_VALID;
}

static NM_CODE Std_ReturnType Nm_Timeout(void)
{
    return Det_ReportRuntimeError(NM_MODULE_ID, 0u, NM_SID_TX_TIMEOUT, NM_E_TX_TIMEOUT);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE boolean Nm_Valid(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    return Nm_Check(invocation, channel) == NM_VALID;
}

static NM_CODE Std_ReturnType Nm_Timeout(void)
{
    /* The optional OEM timeout tracer has no sink in this configuration. */
    return E_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE Std_ReturnType Nm_BusCall(const Nm_CallType *invocation)
{
    const NetworkHandleType network = invocation->network;
    Std_ReturnType status = E_NOT_OK;
    switch (invocation->service) {
        case NM_SID_PASSIVE_START:
            status = CanNm_PassiveStartUp(network);
            break;
        case NM_SID_REQUEST:
            status = CanNm_NetworkRequest(network);
            break;
        case NM_SID_RELEASE:
            status = CanNm_NetworkRelease(network);
            break;
        case NM_SID_REPEAT:
            status = CanNm_RepeatMessageRequest(network);
            break;
        case NM_SID_PDU:
            status = CanNm_GetPduData(network, invocation->data);
            break;
        case NM_SID_NODE:
            status = CanNm_GetNodeIdentifier(network, invocation->data);
            break;
        case NM_SID_LOCAL_NODE:
            status = CanNm_GetLocalNodeIdentifier(network, invocation->data);
            break;
        case NM_SID_GET_STATE:
            status = CanNm_GetState(network, invocation->state, invocation->mode);
            break;
        default:
            break;
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE Std_ReturnType Nm_Provider(const Nm_CallType *invocation)
{
    Std_ReturnType status;
    if (invocation->service == NM_SID_DISABLE) {
        status = CanNm_DisableCommunication(invocation->network);
    } else if (invocation->service == NM_SID_ENABLE) {
        status = CanNm_EnableCommunication(invocation->network);
    } else {
        status = Nm_BusCall(invocation);
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE Std_ReturnType Nm_Provider(const Nm_CallType *invocation)
{
    return Nm_BusCall(invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_CODE Std_ReturnType Nm_Notify(const Nm_CallType *invocation)
{
    Std_ReturnType status = E_OK;
    switch (invocation->service) {
        case NM_SID_NETWORK_START:
            ComM_Nm_NetworkStartIndication(invocation->network);
            break;
        case NM_SID_NETWORK:
            ComM_Nm_NetworkMode(invocation->network);
            break;
        case NM_SID_PREPARE:
            ComM_Nm_PrepareBusSleepMode(invocation->network);
            break;
        case NM_SID_SLEEP:
            ComM_Nm_BusSleepMode(invocation->network);
            break;
        case NM_SID_TX_TIMEOUT:
            status = Nm_Timeout();
            break;
        default:
            status = E_NOT_OK;
            break;
    }
    return status;
}

static NM_CODE uint16 Nm_Owner(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    /* All selected callbacks have service IDs above the request/query range. */
    return (invocation->service >= NM_SID_NETWORK_START) ? nm_config->kernel_partition
                                                         : channel->partition;
}

static NM_CODE uint16 Nm_Current(void)
{
    return (nm_config->transport == NULL_PTR) ? nm_config->kernel_partition
                                              : nm_config->transport->current();
}

static NM_CODE Std_ReturnType
Nm_Local(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    Std_ReturnType status = E_NOT_OK;
    if (invocation->service >= NM_SID_NETWORK_START) {
        status = Nm_Notify(invocation);
    } else if (channel->bus == NM_BUSNM_CANNM) {
        status = Nm_Provider(invocation);
    } else {
        /* No provider for this bus. */
    }
    return status;
}

static NM_CODE Std_ReturnType Nm_Execute(const Nm_CallType *invocation)
{
    const Nm_ChannelConfigType *channel = Nm_Find(invocation->network);
    const uint16 current = Nm_Current();
    Std_ReturnType status = E_NOT_OK;
    if ((channel != NULL_PTR) && (current == Nm_Owner(invocation, channel))) {
        status = Nm_Local(invocation, channel);
    }
    return status;
}

static NM_CODE Std_ReturnType Nm_Dispatch(const Nm_CallType *invocation)
{
    const Nm_ChannelConfigType *channel = Nm_Find(invocation->network);
    Std_ReturnType status = E_NOT_OK;
    if (Nm_Valid(invocation, channel)) {
        const uint16 owner = Nm_Owner(invocation, channel);
        const uint16 current = Nm_Current();
        if (owner == current) {
            status = Nm_Local(invocation, channel);
        } else if (nm_config->transport != NULL_PTR) {
            status = nm_config->transport->forward(owner, &Nm_Execute, invocation);
        } else {
            /* Never fall back to a foreign partition. */
        }
    }
    return status;
}

static NM_CODE void Nm_Callback(NetworkHandleType network, uint8 service)
{
    const Nm_CallType invocation = {.network = network, .service = service};
    const Std_ReturnType result = Nm_Dispatch(&invocation);
    if ((result != E_OK) && (nm_config != NULL_PTR) && (nm_config->transport != NULL_PTR)) {
        nm_config->transport->indication_failed(network, service);
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_CODE void Nm_Init(const Nm_ConfigType *ConfigPtr)
{
    if (ConfigPtr == NULL_PTR) {
        nm_config = &Nm_Config;
    }
}

NM_CODE Std_ReturnType Nm_PassiveStartUp(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_PASSIVE_START};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_NetworkRequest(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_REQUEST};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_NetworkRelease(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_RELEASE};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_RepeatMessageRequest(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_REPEAT};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_GetPduData(NetworkHandleType NetworkHandle, uint8 *nmPduData)
{
    const Nm_CallType invocation = {
        .network = NetworkHandle,
        .service = NM_SID_PDU,
        .data = nmPduData};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_GetNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr)
{
    const Nm_CallType invocation = {
        .network = NetworkHandle,
        .service = NM_SID_NODE,
        .data = nmNodeIdPtr};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType
Nm_GetLocalNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr)
{
    const Nm_CallType invocation = {
        .network = NetworkHandle,
        .service = NM_SID_LOCAL_NODE,
        .data = nmNodeIdPtr};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType
Nm_GetState(NetworkHandleType nmNetworkHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    const Nm_CallType invocation = {
        .network = nmNetworkHandle,
        .service = NM_SID_GET_STATE,
        .state = nmStatePtr,
        .mode = nmModePtr};
    return Nm_Dispatch(&invocation);
}

NM_CODE void Nm_NetworkStartIndication(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_NETWORK_START);
}

NM_CODE void Nm_NetworkMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_NETWORK);
}

NM_CODE void Nm_PrepareBusSleepMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_PREPARE);
}

NM_CODE void Nm_BusSleepMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_SLEEP);
}

NM_CODE void Nm_TxTimeoutException(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_TX_TIMEOUT);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_CODE Std_ReturnType Nm_DisableCommunication(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_DISABLE};
    return Nm_Dispatch(&invocation);
}

NM_CODE Std_ReturnType Nm_EnableCommunication(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_ENABLE};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
