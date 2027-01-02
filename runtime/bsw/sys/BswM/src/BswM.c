/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      BswM.c
 *  @module    BswM  (BSW / System)
 *  @brief     BswM with IMMEDIATE ComM and Dcm inputs and generated actions, run
 *             in caller context. BSWM_STATE protects module data only; the
 *             action runs outside it.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "BswM.h"
#include "BswM_ComM.h"
#include "Bsw_ProfileConfig.h"
#if (ECU_CANSM_ENABLED == STD_ON)
#include "BswM_CanSM.h"
#endif
#if defined(ECU_LINSM_ENABLED) && (ECU_LINSM_ENABLED == STD_ON)
#include "BswM_LinSM.h"
#endif
#include "SchM_BswM.h"
#if (ECU_CANNM_ENABLED == STD_ON)
#include "BswM_Nm.h"
#endif
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#include "BswM_Dcm.h"
#include "Com.h"
#if (ECU_CANNM_ENABLED == STD_ON)
#include "CanNm.h"
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
#include "OsekNm.h"
#endif
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#include "Nm.h"
#endif
#endif

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#if !defined(COM_AR_RELEASE_MAJOR_VERSION) || !defined(COM_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> Com.h: missing AUTOSAR release"
#elif (COM_AR_RELEASE_MAJOR_VERSION != 4U) || (COM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> Com.h: incompatible AUTOSAR release"
#endif
#if (ECU_CANNM_ENABLED == STD_ON)
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> CanNm.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> CanNm.h: incompatible AUTOSAR release"
#endif
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
#if !defined(OSEKNM_AR_RELEASE_MAJOR_VERSION) || !defined(OSEKNM_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> OsekNm.h: missing AUTOSAR release"
#elif (OSEKNM_AR_RELEASE_MAJOR_VERSION != 4U) || (OSEKNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> OsekNm.h: incompatible AUTOSAR release"
#endif
#endif
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> Nm.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> Nm.h: incompatible AUTOSAR release"
#endif
#endif
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> SchM_BswM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> SchM_BswM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#if (ECU_CANNM_ENABLED == STD_ON)
#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON) && !(NM_CAR_WAKE_UP_CALLOUT_ENABLED == STD_ON)
#define BSWM_CAR_WAKE_UP_ACTIVE STD_ON
#else
#define BSWM_CAR_WAKE_UP_ACTIVE STD_OFF
#endif
#else
#define BSWM_CAR_WAKE_UP_ACTIVE STD_OFF
#endif

#if defined(ECU_LINSM_ENABLED) && (ECU_LINSM_ENABLED == STD_ON)
#define BSWM_LINSM_ACTIVE STD_ON
#define BSWM_INITIAL_PORT {.mode = COMM_NO_COMMUNICATION, .linsm_state = LINSM_NO_COM}
#else
#define BSWM_LINSM_ACTIVE STD_OFF
#define BSWM_INITIAL_PORT {.mode = COMM_NO_COMMUNICATION}
#endif

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    ComM_ModeType mode; /**< Latest indication for this port. */
#if (BSWM_CAR_WAKE_UP_ACTIVE == STD_ON)
    boolean car_wake_up; /**< Latched until consumed or reinitialized. */
#endif
    uint32 postponed; /**< Inputs awaiting arbitration. */
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
    /* Independent traffic classes: an NM-only request must not erase pending normal traffic. */
    Dcm_CommunicationModeType normal_mode;
    Dcm_CommunicationModeType nm_mode;
    uint32                    normal_pending;
    uint32                    nm_pending;
#if defined(NM_COM_CONTROL_ENABLED) && (NM_COM_CONTROL_ENABLED == STD_ON)
    boolean nm_disabled; /**< Last successful NM transmit action on this port. */
#endif
#endif
#if (ECU_CANSM_ENABLED == STD_ON)
    uint8 cansm; /**< Independent CanSM input, reset by Init. */
#endif
#if (BSWM_LINSM_ACTIVE == STD_ON)
    LinSM_ModeType linsm_state; /**< Independent LinSM state input, reset by Init. */
    uint8          linsm_sched; /**< Independent LinSM schedule input, reset by Init. */
#endif
} BswM_PortType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define BSWM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "BswM_MemMap.h"
/* All BSWM_STATE. Postponed inputs imply processing: an input received while an action
 * runs is postponed to that processor, never run recursively, and each is arbitrated
 * after it (SWS_BswM_00069). The port takes its value just before arbitration
 * (SWS_BswM_00281), so every postponed input arbitrates the latest value. Init and
 * Deinit keep processing, so no second processor overtakes an action in flight. Every
 * input checks configuration and Deinit drops postponed inputs, so they also imply a
 * configuration. */
static const BswM_ConfigType *bswm_configuration BSWM_SEC_VAR_CLEARED; /**< NULL when uninitialized. */
/** Port states in configuration order; cleared by Init or Deinit. */
static BswM_PortType bswm_ports[COMM_CHANNEL_CAPACITY] BSWM_SEC_VAR_CLEARED;
/** A reset cancels the current owner's remaining steps, even on restart with the same config. */
static boolean cancelled BSWM_SEC_VAR_CLEARED;
static boolean processing BSWM_SEC_VAR_CLEARED; /**< An arbitration is in flight. */
#define BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "BswM_MemMap.h"

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON) && defined(NM_COM_CONTROL_ENABLED) && \
    (NM_COM_CONTROL_ENABLED == STD_ON)
#define BSWM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "BswM_MemMap.h"
/** The single 0x28 network can still be disabled in Nm across a BswM-only restart.
 * Keep the outstanding disable separate from resettable port state until a fresh
 * command settles it. Never infer success for a new port from an old result. */
static boolean           nm_disable_pending BSWM_SEC_VAR_CLEARED;
static NetworkHandleType nm_network BSWM_SEC_VAR_CLEARED; /**< Valid while nm_disable_pending. */
#define BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "BswM_MemMap.h"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM.c -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM.c -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_ResetPorts(void)
{
    const BswM_PortType initial = BSWM_INITIAL_PORT;
    cancelled                   = TRUE;
    for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i)
    {
        bswm_ports[i] = initial;
    }
}

static BSWM_SEC_CODE boolean
BswM_Valid(const BswM_ConfigType *config)
{
    boolean valid = (config != NULL_PTR) && (config->channels != NULL_PTR) && (config->channel_count != 0u) &&
        (config->channel_count <= COMM_CHANNEL_CAPACITY) &&
        ((config->action != NULL_PTR) || (ECU_CANSM_ENABLED == STD_ON) || (BSWM_LINSM_ACTIVE == STD_ON));
    if (valid)
    {
        for (uint16 i = 0u; (i < config->channel_count) && valid; ++i)
        {
            for (uint16 j = 0u; (j < i) && valid; ++j)
            {
                valid = config->channels[i] != config->channels[j];
            }
        }
    }
    return valid;
}

static BSWM_SEC_CODE uint16
BswM_Network(NetworkHandleType network)
{
    uint16 slot = COMM_CHANNEL_CAPACITY;
    if (bswm_configuration != NULL_PTR)
    {
        for (uint16 i = 0u; (i < COMM_CHANNEL_CAPACITY) && (i < bswm_configuration->channel_count); ++i)
        {
            if (network == bswm_configuration->channels[i])
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

/* Only the single processor can claim a new action and clear cancellation. */
static BSWM_SEC_CODE boolean
BswM_Active(void)
{
    SchM_Enter_BswM_BSWM_STATE();
    const boolean active = !cancelled;
    SchM_Exit_BswM_BSWM_STATE();
    return active;
}

static BSWM_SEC_CODE boolean
BswM_Claim(void)
{
    const boolean owner = !processing;
    processing          = TRUE;
    return owner;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#if (ECU_CANNM_ENABLED == STD_ON) && (ECU_OSEKNM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_SetNmRxDisabled(NetworkHandleType Network, boolean stop_rx)
{
    const boolean osek = OsekNm_HasChannel(Network);
    if (BswM_Active())
    {
        if (osek)
        {
            OsekNm_SetRxDisabled(Network, stop_rx);
        }
        else
        {
            CanNm_SetRxDisabled(Network, stop_rx);
        }
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#elif (ECU_CANNM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_SetNmRxDisabled(NetworkHandleType Network, boolean stop_rx)
{
    CanNm_SetRxDisabled(Network, stop_rx);
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#elif (ECU_OSEKNM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_SetNmRxDisabled(NetworkHandleType Network, boolean stop_rx)
{
    OsekNm_SetRxDisabled(Network, stop_rx);
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#else
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_SetNmRxDisabled(NetworkHandleType Network, boolean stop_rx)
{
    (void)Network;
    (void)stop_rx;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
/* The validated 0x28 profile binds normal traffic to Tx group 1 and Rx group 0.
 * Each external operation is claimed separately. A reset during one drops the rest. */
static BSWM_SEC_CODE void
BswM_NormalControl(boolean stop_tx, boolean stop_rx)
{
    if (stop_tx)
    {
        Com_IpduGroupStop(1u);
    }
    else
    {
        Com_IpduGroupStart(1u, FALSE);
    }
    if (BswM_Active())
    {
        if (stop_rx)
        {
            Com_IpduGroupStop(0u);
        }
        else
        {
            Com_IpduGroupStart(0u, FALSE);
            if (BswM_Active())
            {
                Com_EnableReceptionDM(0u);
            }
        }
    }
}

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#if defined(NM_COM_CONTROL_ENABLED) && (NM_COM_CONTROL_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE boolean
BswM_NmNeedsChange(uint16 slot, NetworkHandleType network, boolean stop_tx)
{
    return !cancelled && (slot < COMM_CHANNEL_CAPACITY) &&
        ((bswm_ports[slot].nm_disabled != stop_tx) || (nm_disable_pending && (nm_network == network)));
}

static BSWM_SEC_CODE Std_ReturnType
BswM_ApplyNmTxControl(NetworkHandleType network, boolean stop_tx)
{
    Std_ReturnType status = E_OK;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16  slot   = BswM_Network(network);
    const boolean change = BswM_NmNeedsChange(slot, network, stop_tx);
    if (change && stop_tx)
    {
        nm_disable_pending = TRUE;
        nm_network         = network;
    }
    SchM_Exit_BswM_BSWM_STATE();
    if (change)
    {
        status = stop_tx ? Nm_DisableCommunication(network) : Nm_EnableCommunication(network);
        SchM_Enter_BswM_BSWM_STATE();
        if (!cancelled)
        {
            nm_disable_pending = FALSE;
            if (status == E_OK)
            {
                bswm_ports[slot].nm_disabled = stop_tx;
            }
        }
        SchM_Exit_BswM_BSWM_STATE();
    }
    return status;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#else
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE Std_ReturnType
BswM_ApplyNmTxControl(NetworkHandleType network, boolean stop_tx)
{
    (void)network;
    (void)stop_tx;
    return E_OK;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE Std_ReturnType
BswM_DcmAction(NetworkHandleType network, Dcm_CommunicationModeType mode)
{
    const boolean  stop_tx = (mode & 1u) != 0u;
    const boolean  stop_rx = (mode & 2u) != 0u;
    Std_ReturnType status  = E_OK;
    if (((mode < 4u) || (mode >= 8u)) && BswM_Active())
    {
        BswM_NormalControl(stop_tx, stop_rx);
    }
    if ((mode >= 4u) && BswM_Active())
    {
        BswM_SetNmRxDisabled(network, stop_rx);
        status = BswM_ApplyNmTxControl(network, stop_tx);
    }
    return status;
}

/* Take both directions of a combined request before any external call. */
static BSWM_SEC_CODE BswM_ModeActionType
BswM_TakeDcm(BswM_PortType *port, uint8 *mode)
{
    BswM_ModeActionType action = NULL_PTR;
    if (port->normal_pending != 0u)
    {
        --port->normal_pending;
        *mode = port->normal_mode & 3u;
        if ((port->nm_pending != 0u) && (port->nm_mode == port->normal_mode))
        {
            --port->nm_pending;
            *mode = port->normal_mode;
        }
        action = &BswM_DcmAction;
    }
    else if (port->nm_pending != 0u)
    {
        --port->nm_pending;
        *mode  = (port->nm_mode & 3u) | 4u;
        action = &BswM_DcmAction;
    }
    else
    {
        /* No diagnostic input on this port. */
    }
    return action;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#else
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE BswM_ModeActionType
BswM_TakeDcm(BswM_PortType *port, uint8 *mode)
{
    (void)port;
    (void)mode;
    return NULL_PTR;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
/* Called by the claimed processor only. Take the latest value for each pending input. */
static BSWM_SEC_CODE void
BswM_Process(void)
{
    boolean owner = TRUE;
    while (owner)
    {
        BswM_ModeActionType action                       = NULL_PTR;
        void (*action_failed)(NetworkHandleType Network) = NULL_PTR;
        NetworkHandleType network                        = 0u;
        uint8             mode                           = 0u;
        SchM_Enter_BswM_BSWM_STATE();
        if (bswm_configuration != NULL_PTR)
        {
            for (uint16 i = 0u; (i < COMM_CHANNEL_CAPACITY) && (i < bswm_configuration->channel_count); ++i)
            {
                BswM_PortType *port = &bswm_ports[i];
                action              = BswM_TakeDcm(port, &mode);
                if ((action == NULL_PTR) && (port->postponed != 0u))
                {
                    --port->postponed;
                    action = bswm_configuration->action;
                    mode   = port->mode;
                }
                if (action != NULL_PTR)
                {
                    cancelled     = FALSE;
                    action_failed = bswm_configuration->action_failed;
                    network       = bswm_configuration->channels[i];
                    break;
                }
            }
        }
        owner      = action != NULL_PTR;
        processing = owner;
        SchM_Exit_BswM_BSWM_STATE();
        if (owner)
        {
            const Std_ReturnType result = action(network, mode);
            if ((result != E_OK) && (action_failed != NULL_PTR) && BswM_Active())
            {
                action_failed(network);
            }
        }
    }
}

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_Init(const BswM_ConfigType *ConfigPtr)
{
    if (BswM_Valid(ConfigPtr))
    {
        SchM_Enter_BswM_BSWM_STATE();
        bswm_configuration = ConfigPtr;
        BswM_ResetPorts();
        SchM_Exit_BswM_BSWM_STATE();
    }
}

BSWM_SEC_CODE void
BswM_Deinit(void)
{
    SchM_Enter_BswM_BSWM_STATE();
    bswm_configuration = NULL_PTR;
    BswM_ResetPorts();
    SchM_Exit_BswM_BSWM_STATE();
}

/* MR12 RULE 8.7 VIOLATION: standard main function (SWS_BswM_00053) that the selected
 * all-IMMEDIATE profile does not schedule; see the BswM deviation record. */
BSWM_SEC_CODE void
BswM_MainFunction(void)
{
    /* SWS_BswM_00075 evaluates rules with DEFERRED inputs here. The selected
     * configuration contains only IMMEDIATE inputs, evaluated in their actual
     * callbacks. There is no deferred work and no added periodic arbitration.
     */
}

BSWM_SEC_CODE void
BswM_ComM_CurrentMode(NetworkHandleType Network, ComM_ModeType RequestedMode)
{
    boolean owner = FALSE;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if ((slot < COMM_CHANNEL_CAPACITY) && (RequestedMode <= COMM_FULL_COMMUNICATION))
    {
        bswm_ports[slot].mode = RequestedMode;
        if (bswm_configuration->action != NULL_PTR)
        {
            ++bswm_ports[slot].postponed;
            owner = BswM_Claim();
        }
    }
    SchM_Exit_BswM_BSWM_STATE();
    if (owner)
    {
        BswM_Process();
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#if (ECU_CANSM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_CanSM_CurrentState(NetworkHandleType Network, CanSM_BswMCurrentStateType CurrentState)
{
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        bswm_ports[slot].cansm = (uint8)CurrentState;
    }
    SchM_Exit_BswM_BSWM_STATE();
}

BSWM_SEC_CODE Std_ReturnType
BswM_GetCanSMState(NetworkHandleType network, uint8 *state)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(network);
    if ((slot < COMM_CHANNEL_CAPACITY) && (state != NULL_PTR))
    {
        *state = bswm_ports[slot].cansm;
        result = E_OK;
    }
    SchM_Exit_BswM_BSWM_STATE();
    return result;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#if (BSWM_LINSM_ACTIVE == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_LinSM_CurrentState(NetworkHandleType Network, LinSM_ModeType CurrentState)
{
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        bswm_ports[slot].linsm_state = CurrentState;
    }
    SchM_Exit_BswM_BSWM_STATE();
}

BSWM_SEC_CODE void
BswM_LinSM_CurrentSchedule(NetworkHandleType Network, LinIf_SchHandleType CurrentSchedule)
{
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        bswm_ports[slot].linsm_sched = CurrentSchedule;
    }
    SchM_Exit_BswM_BSWM_STATE();
}

BSWM_SEC_CODE Std_ReturnType
BswM_GetLinSMState(NetworkHandleType network, LinSM_ModeType *state)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(network);
    if ((slot < COMM_CHANNEL_CAPACITY) && (state != NULL_PTR))
    {
        *state = bswm_ports[slot].linsm_state;
        result = E_OK;
    }
    SchM_Exit_BswM_BSWM_STATE();
    return result;
}

BSWM_SEC_CODE Std_ReturnType
BswM_GetLinSMSchedule(NetworkHandleType network, LinIf_SchHandleType *schedule)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(network);
    if ((slot < COMM_CHANNEL_CAPACITY) && (schedule != NULL_PTR))
    {
        *schedule = bswm_ports[slot].linsm_sched;
        result    = E_OK;
    }
    SchM_Exit_BswM_BSWM_STATE();
    return result;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_Dcm_CommunicationMode_CurrentState(NetworkHandleType Network, Dcm_CommunicationModeType RequestedMode)
{
    boolean owner = FALSE;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if ((slot < COMM_CHANNEL_CAPACITY) && (RequestedMode <= 11u))
    {
        BswM_PortType *port = &bswm_ports[slot];
        if ((RequestedMode < 4u) || (RequestedMode >= 8u))
        {
            port->normal_mode = RequestedMode;
            ++port->normal_pending;
        }
        if (RequestedMode >= 4u)
        {
            port->nm_mode = RequestedMode;
            ++port->nm_pending;
        }
        owner = BswM_Claim();
    }
    SchM_Exit_BswM_BSWM_STATE();
    if (owner)
    {
        BswM_Process();
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#if (BSWM_CAR_WAKE_UP_ACTIVE == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_Nm_CarWakeUpIndication(NetworkHandleType Network)
{
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        bswm_ports[slot].car_wake_up = TRUE;
    }
    SchM_Exit_BswM_BSWM_STATE();
}

BSWM_SEC_CODE boolean
BswM_TakeCarWakeUp(NetworkHandleType network)
{
    boolean pending = FALSE;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        pending                      = bswm_ports[slot].car_wake_up;
        bswm_ports[slot].car_wake_up = FALSE;
    }
    SchM_Exit_BswM_BSWM_STATE();
    return pending;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif
