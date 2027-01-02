/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Nm.c
 *  @module    Nm  (BSW / Communication)
 *  @brief     Nm dispatches selected CAN channels between ComM and CanNm.
 *  @details   Init publishes the immutable channel configuration before
 *             requests begin.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Nm.h"
#include "Bsw_ProfileConfig.h"
#if (ECU_CANNM_ENABLED == STD_ON)
#include "CanNm.h"
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
#include "OsekNm.h"
#endif
#include "ComM_Nm.h"
#if (NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
#include "Nm_Externals.h"
#endif
#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON) && !(NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
#include "BswM_Nm.h"
#endif
#include "Nm_Cfg.h"
#include "SchM_Nm.h"
#if (NM_DEV_ERROR_DETECT == STD_ON)
#include "Det.h"
#endif

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON) && !(NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(BSWM_AR_RELEASE_MAJOR_VERSION) || !defined(BSWM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> BswM_Nm.h: missing AUTOSAR release"
#elif (BSWM_AR_RELEASE_MAJOR_VERSION != 4U) || (BSWM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> BswM_Nm.h: incompatible AUTOSAR release"
#endif
#endif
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
#if (ECU_CANNM_ENABLED == STD_ON)
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> CanNm.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> CanNm.h: incompatible AUTOSAR release"
#endif
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(OSEKNM_AR_RELEASE_MAJOR_VERSION) || !defined(OSEKNM_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> OsekNm.h: missing AUTOSAR release"
#elif (OSEKNM_AR_RELEASE_MAJOR_VERSION != 4U) || (OSEKNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> OsekNm.h: incompatible AUTOSAR release"
#endif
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

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#if defined(CANNM_PASSIVE_MODE_ENABLED) && (CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define NM_CAN_PASSIVE TRUE
#else
#define NM_CAN_PASSIVE FALSE
#endif
#if defined(OSEKNM_PASSIVE_MODE_ENABLED) && (OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define NM_OSEK_PASSIVE TRUE
#else
#define NM_OSEK_PASSIVE FALSE
#endif
#define NM_SID_DISABLE       0x04u
#define NM_SID_ENABLE        0x05u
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
#define NM_SID_CAR_WAKE_UP   0x1du
#if (NM_PARTIAL_NETWORK_SUPPORT_ENABLED == STD_ON)
#define NM_SID_PNC_RX      0x25u
#define NM_SID_UPDATE_IRA  0x26u
#define NM_SID_PNC_TX      0x27u
#define NM_SID_PNC_CONFIRM 0x29u
#endif
#define NM_VALID             0xffu
#define NM_E_UNINIT          0x00u
#define NM_E_INVALID_CHANNEL 0x01u
#define NM_E_PARAM_POINTER   0x02u
#if (NM_DEV_ERROR_DETECT == STD_ON)
#define NM_E_TX_TIMEOUT 0x80u
#endif

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    uint32 remaining[8]; /**< Independent PNC reset timers in Nm ticks. */
    uint8  pending;      /**< Requests observed since last Nm tick. */
    uint8  active;       /**< Last published request vector. */
} Nm_RequestsType;

typedef struct
{
    Nm_RequestsType external;  /**< Per-channel ERA. */
    uint8           internal;  /**< Latest IRA supplied by the channel owner. */
    uint8           confirmed; /**< Last successfully transmitted vector. */
    boolean         remote;    /**< Silence on the bus. */
    boolean         ready;     /**< Peer coordinator requests sleep. */
} Nm_NetworkStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define NM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Nm_MemMap.h"
static NM_SEC_VAR_CLEARED Nm_RequestsType      nm_aggregate; /**< ECU-wide EIRA, protected by NM_STATE. */
static NM_SEC_VAR_CLEARED Nm_NetworkStateType  nm_state[NM_CHANNEL_CAPACITY]; /**< Protected by NM_STATE. */
static NM_SEC_VAR_CLEARED const Nm_ConfigType *nm_config;                     /**< Written only during Init. */
#define NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Nm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Nm.c -> Nm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.c -> Nm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE const Nm_ChannelConfigType *
Nm_Find(NetworkHandleType network, uint16 *slot)
{
    const Nm_ChannelConfigType *channel = NULL_PTR;
    if (nm_config != NULL_PTR)
    {
        for (uint16 i = 0u; (i < NM_CHANNEL_CAPACITY) && (i < nm_config->channel_count); ++i)
        {
            if (nm_config->channels[i].network == network)
            {
                channel = &nm_config->channels[i];
                if (slot != NULL_PTR)
                {
                    *slot = i;
                }
                break;
            }
        }
    }
    return channel;
}

static NM_SEC_CODE boolean
Nm_Prv_Passive(const Nm_ChannelConfigType *channel)
{
    return channel->passive || ((channel->bus == NM_BUSNM_CANNM) && NM_CAN_PASSIVE) ||
        ((channel->bus == NM_BUSNM_GENERICNM) && NM_OSEK_PASSIVE);
}

static NM_SEC_CODE uint8
Nm_Check(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    const uint8   service = invocation->service;
    const boolean active  = (service == NM_SID_REQUEST) || (service == NM_SID_RELEASE) || (service == NM_SID_REPEAT) ||
        (service == NM_SID_DISABLE) || (service == NM_SID_ENABLE);
    const boolean read  = (service == NM_SID_PDU) || (service == NM_SID_NODE) || (service == NM_SID_LOCAL_NODE);
    uint8         error = NM_VALID;
    if ((channel == NULL_PTR) || (active && Nm_Prv_Passive(channel)))
    {
        error = (nm_config == NULL_PTR) ? NM_E_UNINIT : NM_E_INVALID_CHANNEL;
    }
    else if (
        (read && (invocation->data == NULL_PTR)) ||
        ((service == NM_SID_GET_STATE) && ((invocation->state == NULL_PTR) || (invocation->mode == NULL_PTR))))
    {
        error = NM_E_PARAM_POINTER;
    }
    else
    {
        /* Valid channel and outputs. */
    }
    return error;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#if (NM_DEV_ERROR_DETECT == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE boolean
Nm_Prv_Validate(uint8 service, uint8 error)
{
    if (error != NM_VALID)
    {
        (void)Det_ReportError(NM_MODULE_ID, 0u, service, error);
    }
    return error == NM_VALID;
}

static NM_SEC_CODE Std_ReturnType
Nm_Timeout(void)
{
    return Det_ReportRuntimeError(NM_MODULE_ID, 0u, NM_SID_TX_TIMEOUT, NM_E_TX_TIMEOUT);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE boolean
Nm_Prv_Validate(uint8 service, uint8 error)
{
    (void)service;
    return error == NM_VALID;
}

static NM_SEC_CODE Std_ReturnType
Nm_Timeout(void)
{
    /* The optional OEM timeout tracer has no sink in this configuration. */
    return E_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#if (ECU_CANNM_ENABLED == STD_ON)
#if (CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmActiveCall(NetworkHandleType network, uint8 service)
{
    (void)network;
    (void)service;
    return E_NOT_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmActiveCall(NetworkHandleType network, uint8 service)
{
    Std_ReturnType status = E_NOT_OK;
    switch (service)
    {
        case NM_SID_REQUEST:
            status = CanNm_NetworkRequest(network);
            break;
        case NM_SID_RELEASE:
            status = CanNm_NetworkRelease(network);
            break;
        case NM_SID_REPEAT:
            status = CanNm_RepeatMessageRequest(network);
            break;
        default:
            break;
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmBusCall(const Nm_CallType *invocation)
{
    const NetworkHandleType network = invocation->network;
    Std_ReturnType          status  = E_NOT_OK;
    switch (invocation->service)
    {
        case NM_SID_PASSIVE_START:
            status = CanNm_PassiveStartUp(network);
            break;
        case NM_SID_REQUEST:
        case NM_SID_RELEASE:
        case NM_SID_REPEAT:
            status = Nm_CanNmActiveCall(network, invocation->service);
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

#if (NM_COM_CONTROL_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmProvider(const Nm_CallType *invocation)
{
    Std_ReturnType status;
    if (invocation->service == NM_SID_DISABLE)
    {
        status = CanNm_DisableCommunication(invocation->network);
    }
    else if (invocation->service == NM_SID_ENABLE)
    {
        status = CanNm_EnableCommunication(invocation->network);
    }
    else
    {
        status = Nm_CanNmBusCall(invocation);
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmProvider(const Nm_CallType *invocation)
{
    return Nm_CanNmBusCall(invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_CanNmProvider(const Nm_CallType *invocation)
{
    (void)invocation;
    return E_NOT_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#if (ECU_OSEKNM_ENABLED == STD_ON)
#if (OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmActiveCall(NetworkHandleType network, uint8 service)
{
    (void)network;
    (void)service;
    return E_NOT_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmActiveCall(NetworkHandleType network, uint8 service)
{
    Std_ReturnType status = E_NOT_OK;
    switch (service)
    {
        case NM_SID_REQUEST:
            status = OsekNm_NetworkRequest(network);
            break;
        case NM_SID_RELEASE:
            status = OsekNm_NetworkRelease(network);
            break;
        case NM_SID_REPEAT:
        default:
            break;
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmBusCall(const Nm_CallType *invocation)
{
    const NetworkHandleType network = invocation->network;
    Std_ReturnType          status  = E_NOT_OK;
    switch (invocation->service)
    {
        case NM_SID_PASSIVE_START:
            status = OsekNm_PassiveStartUp(network);
            break;
        case NM_SID_REQUEST:
        case NM_SID_RELEASE:
        case NM_SID_REPEAT:
            status = Nm_OsekNmActiveCall(network, invocation->service);
            break;
        case NM_SID_PDU:
            status = OsekNm_GetPduData(network, invocation->data);
            break;
        case NM_SID_NODE:
            status = OsekNm_GetNodeIdentifier(network, invocation->data);
            break;
        case NM_SID_LOCAL_NODE:
            status = OsekNm_GetLocalNodeIdentifier(network, invocation->data);
            break;
        case NM_SID_GET_STATE:
            status = OsekNm_GetState(network, invocation->state, invocation->mode);
            break;
        default:
            break;
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#if (NM_COM_CONTROL_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmProvider(const Nm_CallType *invocation)
{
    Std_ReturnType status;
    if (invocation->service == NM_SID_DISABLE)
    {
        status = OsekNm_DisableCommunication(invocation->network);
    }
    else if (invocation->service == NM_SID_ENABLE)
    {
        status = OsekNm_EnableCommunication(invocation->network);
    }
    else
    {
        status = Nm_OsekNmBusCall(invocation);
    }
    return status;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmProvider(const Nm_CallType *invocation)
{
    return Nm_OsekNmBusCall(invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE Std_ReturnType
Nm_OsekNmProvider(const Nm_CallType *invocation)
{
    (void)invocation;
    return E_NOT_OK;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#if (NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
#define NM_WAKE_TARGET NM_CAR_WAKE_UP_CALLOUT
#elif (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON)
#define NM_WAKE_TARGET BswM_Nm_CarWakeUpIndication
#else
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE void
Nm_Prv_NoWakeTarget(NetworkHandleType network)
{
    (void)network;
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#define NM_WAKE_TARGET Nm_Prv_NoWakeTarget
#endif

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"

static NM_SEC_CODE Std_ReturnType
Nm_Notify(const Nm_CallType *invocation)
{
    Std_ReturnType status = E_OK;
    switch (invocation->service)
    {
        case NM_SID_CAR_WAKE_UP:
            NM_WAKE_TARGET(invocation->network);
            break;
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

static NM_SEC_CODE uint16
Nm_Owner(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    /* All selected callbacks have service IDs above the request/query range. */
    return (invocation->service >= NM_SID_NETWORK_START) ? nm_config->kernel_partition : channel->partition;
}

static NM_SEC_CODE uint16
Nm_Current(void)
{
    return (nm_config->transport == NULL_PTR) ? nm_config->kernel_partition : nm_config->transport->current();
}

static NM_SEC_CODE Std_ReturnType
Nm_Local(const Nm_CallType *invocation, const Nm_ChannelConfigType *channel)
{
    Std_ReturnType status = E_NOT_OK;
    if (invocation->service >= NM_SID_NETWORK_START)
    {
        status = Nm_Notify(invocation);
    }
    else if (channel->bus == NM_BUSNM_CANNM)
    {
        status = Nm_CanNmProvider(invocation);
    }
    else if (channel->bus == NM_BUSNM_GENERICNM)
    {
        status = Nm_OsekNmProvider(invocation);
    }
    else
    {
        /* No provider for this bus. */
    }
    return status;
}

static NM_SEC_CODE Std_ReturnType
Nm_Execute(const Nm_CallType *invocation)
{
    const Nm_ChannelConfigType *channel = Nm_Find(invocation->network, NULL_PTR);
    const uint16                current = Nm_Current();
    Std_ReturnType              status  = E_NOT_OK;
    if ((channel != NULL_PTR) && (current == Nm_Owner(invocation, channel)))
    {
        status = Nm_Local(invocation, channel);
    }
    return status;
}

static NM_SEC_CODE Std_ReturnType
Nm_Dispatch(const Nm_CallType *invocation)
{
    const Nm_ChannelConfigType *channel = Nm_Find(invocation->network, NULL_PTR);
    Std_ReturnType              status  = E_NOT_OK;
    if (Nm_Prv_Validate(invocation->service, Nm_Check(invocation, channel)))
    {
        const uint16 owner   = Nm_Owner(invocation, channel);
        const uint16 current = Nm_Current();
        if (owner == current)
        {
            status = Nm_Local(invocation, channel);
        }
        else if (nm_config->transport != NULL_PTR)
        {
            status = nm_config->transport->forward(owner, &Nm_Execute, invocation);
        }
        else
        {
            /* Never fall back to a foreign partition. */
        }
    }
    return status;
}

static NM_SEC_CODE void
Nm_Callback(NetworkHandleType network, uint8 service)
{
    const Nm_CallType    invocation = {.network = network, .service = service};
    const Std_ReturnType result     = Nm_Dispatch(&invocation);
    if ((result != E_OK) && (nm_config != NULL_PTR) && (nm_config->transport != NULL_PTR))
    {
        nm_config->transport->indication_failed(network, service);
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE boolean
Nm_Expire(Nm_RequestsType *requests, uint32 reset)
{
    const uint8 previous = requests->active;
    for (uint8 i = 0u; i < 8u; ++i)
    {
        const uint8 bit = (uint8)(1u << i);
        if ((requests->pending & bit) != 0u)
        {
            requests->remaining[i] = reset;
            requests->active |= bit;
        }
        else if (requests->remaining[i] != 0u)
        {
            --requests->remaining[i];
            if (requests->remaining[i] == 0u)
            {
                requests->active &= (uint8)~bit;
            }
        }
        else
        {
            /* Inactive PNC. */
        }
    }
    requests->pending = 0u;
    return previous != requests->active;
}

NM_SEC_CODE void
Nm_MainFunction(void)
{
    if (nm_config != NULL_PTR)
    {
        uint32 reset = 0u;
        for (uint16 i = 0u; (i < NM_CHANNEL_CAPACITY) && (i < nm_config->channel_count); ++i)
        {
            const Nm_ChannelConfigType *channel = &nm_config->channels[i];
            if (channel->reset != 0u)
            {
                reset = channel->reset;
                SchM_Enter_Nm_NM_STATE();
                const boolean changed = Nm_Expire(&nm_state[i].external, reset);
                const uint8   era     = nm_state[i].external.active;
                SchM_Exit_Nm_NM_STATE();
                if (changed)
                {
                    ComM_Nm_UpdateERA(channel->network, &era);
                }
            }
        }
        if (reset != 0u)
        {
            SchM_Enter_Nm_NM_STATE();
            const boolean changed = Nm_Expire(&nm_aggregate, reset);
            const uint8   eira    = nm_aggregate.active;
            SchM_Exit_Nm_NM_STATE();
            if (changed)
            {
                ComM_Nm_UpdateEIRA(&eira);
            }
        }
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if (NM_PARTIAL_NETWORK_SUPPORT_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE boolean
Nm_Prv_PncValid(uint8 service, const Nm_ChannelConfigType *channel, boolean missing)
{
    uint8 error = NM_VALID;
    if (nm_config == NULL_PTR)
    {
        error = NM_E_UNINIT;
    }
    else if ((channel == NULL_PTR) || (channel->reset == 0u))
    {
        /* A channel without a reset timer has no static PNC vector. */
        error = NM_E_INVALID_CHANNEL;
    }
    else if (missing)
    {
        error = NM_E_PARAM_POINTER;
    }
    else
    {
        /* Valid vector and channel. */
    }
    return Nm_Prv_Validate(service, error);
}

NM_SEC_CODE void
Nm_PncBitVectorRxIndication(
    NetworkHandleType NetworkHandle,
    const uint8      *PncBitVectorPtr,
    boolean          *RelevantPncRequestDetectedPtr)
{
    uint16                      slot    = 0u;
    const Nm_ChannelConfigType *channel = Nm_Find(NetworkHandle, &slot);
    if (Nm_Prv_PncValid(
            NM_SID_PNC_RX,
            channel,
            (PncBitVectorPtr == NULL_PTR) || (RelevantPncRequestDetectedPtr == NULL_PTR)))
    {
        const uint8 relevant           = *PncBitVectorPtr & channel->filter;
        *RelevantPncRequestDetectedPtr = relevant != 0u;
        SchM_Enter_Nm_NM_STATE();
        nm_state[slot].external.pending |= relevant;
        nm_aggregate.pending |= relevant;
        SchM_Exit_Nm_NM_STATE();
    }
}

NM_SEC_CODE void
Nm_UpdateIRA(NetworkHandleType NetworkHandle, const uint8 *PncBitVectorPtr)
{
    uint16                      slot    = 0u;
    const Nm_ChannelConfigType *channel = Nm_Find(NetworkHandle, &slot);
    if (Nm_Prv_PncValid(NM_SID_UPDATE_IRA, channel, (PncBitVectorPtr == NULL_PTR)))
    {
        SchM_Enter_Nm_NM_STATE();
        nm_state[slot].internal = *PncBitVectorPtr;
        SchM_Exit_Nm_NM_STATE();
    }
}

NM_SEC_CODE void
Nm_PncBitVectorTxIndication(NetworkHandleType NetworkHandle, uint8 *PncBitVectorPtr)
{
    uint16                      slot    = 0u;
    const Nm_ChannelConfigType *channel = Nm_Find(NetworkHandle, &slot);
    if (Nm_Prv_PncValid(NM_SID_PNC_TX, channel, (PncBitVectorPtr == NULL_PTR)))
    {
        SchM_Enter_Nm_NM_STATE();
        *PncBitVectorPtr = nm_state[slot].internal;
        nm_aggregate.pending |= nm_state[slot].internal & channel->filter;
        SchM_Exit_Nm_NM_STATE();
    }
}

NM_SEC_CODE void
Nm_PncBitVectorTxConfirmation(NetworkHandleType NetworkHandle, const uint8 *PncBitVectorPtr, Std_ReturnType result)
{
    uint16                      slot    = 0u;
    const Nm_ChannelConfigType *channel = Nm_Find(NetworkHandle, &slot);
    if (Nm_Prv_PncValid(NM_SID_PNC_CONFIRM, channel, (PncBitVectorPtr == NULL_PTR)) && (result == E_OK))
    {
        SchM_Enter_Nm_NM_STATE();
        nm_state[slot].confirmed = *PncBitVectorPtr;
        SchM_Exit_Nm_NM_STATE();
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_REMOTE_SLEEP_IND_ENABLED == STD_ON) || (NM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
static NM_SEC_CODE void
Nm_SleepStatus(NetworkHandleType network, boolean peer, boolean value)
{
    uint16                      slot    = 0u;
    const Nm_ChannelConfigType *channel = Nm_Find(network, &slot);
    if (channel != NULL_PTR)
    {
        SchM_Enter_Nm_NM_STATE();
        if (peer)
        {
            nm_state[slot].ready = value;
        }
        else
        {
            nm_state[slot].remote = value;
        }
        SchM_Exit_Nm_NM_STATE();
    }
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_REMOTE_SLEEP_IND_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE void
Nm_RemoteSleepIndication(NetworkHandleType nmChannelHandle)
{
    Nm_SleepStatus(nmChannelHandle, FALSE, TRUE);
}

NM_SEC_CODE void
Nm_RemoteSleepCancellation(NetworkHandleType nmChannelHandle)
{
    Nm_SleepStatus(nmChannelHandle, FALSE, FALSE);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE void
Nm_CoordReadyToSleepIndication(NetworkHandleType nmChannelHandle)
{
    Nm_SleepStatus(nmChannelHandle, TRUE, TRUE);
}

NM_SEC_CODE void
Nm_CoordReadyToSleepCancellation(NetworkHandleType nmChannelHandle)
{
    Nm_SleepStatus(nmChannelHandle, TRUE, FALSE);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE void
Nm_CarWakeUpIndication(NetworkHandleType nmChannelHandle)
{
    Nm_Callback(nmChannelHandle, NM_SID_CAR_WAKE_UP);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE void
Nm_Init(const Nm_ConfigType *ConfigPtr)
{
    if (ConfigPtr == NULL_PTR)
    {
        SchM_Enter_Nm_NM_STATE();
        for (uint16 i = 0u; i < NM_CHANNEL_CAPACITY; ++i)
        {
            nm_state[i] = (Nm_NetworkStateType){0};
        }
        nm_aggregate = (Nm_RequestsType){0};
        nm_config    = &Nm_Config;
        SchM_Exit_Nm_NM_STATE();
    }
}

NM_SEC_CODE Std_ReturnType
Nm_PassiveStartUp(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_PASSIVE_START};
    return Nm_Dispatch(&invocation);
}

NM_SEC_CODE Std_ReturnType
Nm_NetworkRequest(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_REQUEST};
    return Nm_Dispatch(&invocation);
}

NM_SEC_CODE Std_ReturnType
Nm_NetworkRelease(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_RELEASE};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if (NM_NODE_DETECTION_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE Std_ReturnType
Nm_RepeatMessageRequest(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_REPEAT};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_PDU_DATA_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE Std_ReturnType
Nm_GetPduData(NetworkHandleType NetworkHandle, uint8 *nmPduData)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_PDU, .data = nmPduData};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_NODE_ID_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE Std_ReturnType
Nm_GetNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_NODE, .data = nmNodeIdPtr};
    return Nm_Dispatch(&invocation);
}

NM_SEC_CODE Std_ReturnType
Nm_GetLocalNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_LOCAL_NODE, .data = nmNodeIdPtr};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE Std_ReturnType
Nm_GetState(NetworkHandleType nmNetworkHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    const Nm_CallType invocation =
        {.network = nmNetworkHandle, .service = NM_SID_GET_STATE, .state = nmStatePtr, .mode = nmModePtr};
    return Nm_Dispatch(&invocation);
}

NM_SEC_CODE void
Nm_NetworkStartIndication(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_NETWORK_START);
}

NM_SEC_CODE void
Nm_NetworkMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_NETWORK);
}

NM_SEC_CODE void
Nm_PrepareBusSleepMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_PREPARE);
}

NM_SEC_CODE void
Nm_BusSleepMode(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_SLEEP);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if (NM_TX_TIMEOUT_EXCEPTION_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE void
Nm_TxTimeoutException(NetworkHandleType nmNetworkHandle)
{
    Nm_Callback(nmNetworkHandle, NM_SID_TX_TIMEOUT);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#if (NM_COM_CONTROL_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
NM_SEC_CODE Std_ReturnType
Nm_DisableCommunication(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_DISABLE};
    return Nm_Dispatch(&invocation);
}

NM_SEC_CODE Std_ReturnType
Nm_EnableCommunication(NetworkHandleType NetworkHandle)
{
    const Nm_CallType invocation = {.network = NetworkHandle, .service = NM_SID_ENABLE};
    return Nm_Dispatch(&invocation);
}
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
