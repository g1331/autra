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
 *  @brief     BswM with IMMEDIATE ComM mode inputs and generated actions, run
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

#if defined(ECU_LINSM_ENABLED) && (ECU_LINSM_ENABLED == STD_ON)
#define BSWM_LINSM_ACTIVE STD_ON
#else
#define BSWM_LINSM_ACTIVE STD_OFF
#endif

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    ComM_ModeType mode;        /**< Latest indication for this port. */
    uint32        postponed;   /**< Inputs awaiting arbitration. */
    boolean       nm_disabled; /**< Last successful NM transmit action on this port. */
    uint8         cansm;       /**< Independent CanSM input, reset by Init. */
    uint8         linsm_state; /**< Independent LinSM state input, reset by Init. */
    uint8         linsm_sched; /**< Independent LinSM schedule input, reset by Init. */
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
static boolean       processing BSWM_SEC_VAR_CLEARED; /**< An arbitration is in flight. */
#define BSWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "BswM_MemMap.h"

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
    for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i)
    {
        bswm_ports[i].mode        = COMM_NO_COMMUNICATION;
        bswm_ports[i].postponed   = 0u;
        bswm_ports[i].cansm       = 0u;
        bswm_ports[i].linsm_state = 0u;
        bswm_ports[i].linsm_sched = 0u;
        bswm_ports[i].nm_disabled = FALSE;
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

/* Called by the claimed processor only; arbitrates postponed inputs until none is left. */
static BSWM_SEC_CODE void
BswM_Process(void)
{
    boolean owner = TRUE;
    while (owner)
    {
        BswM_ModeActionType action                       = NULL_PTR;
        void (*action_failed)(NetworkHandleType Network) = NULL_PTR;
        NetworkHandleType network                        = 0u;
        ComM_ModeType     mode                           = COMM_NO_COMMUNICATION;
        SchM_Enter_BswM_BSWM_STATE();
        if (bswm_configuration != NULL_PTR)
        {
            for (uint16 i = 0u; (i < COMM_CHANNEL_CAPACITY) && (i < bswm_configuration->channel_count); ++i)
            {
                BswM_PortType *port = &bswm_ports[i];
                if (port->postponed != 0u)
                {
                    --port->postponed;
                    action        = bswm_configuration->action;
                    action_failed = bswm_configuration->action_failed;
                    network       = bswm_configuration->channels[i];
                    mode          = port->mode;
                    break;
                }
            }
        }
        if (action == NULL_PTR)
        {
            processing = FALSE;
            owner      = FALSE;
        }
        SchM_Exit_BswM_BSWM_STATE();
        if (owner)
        {
            const Std_ReturnType result = action(network, mode);
            if ((result != E_OK) && (action_failed != NULL_PTR))
            {
                action_failed(network);
            }
        }
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#if (ECU_CANSM_ENABLED == STD_ON) || (BSWM_LINSM_ACTIVE == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE uint16
BswM_Network(NetworkHandleType network)
{
    uint16 slot = COMM_CHANNEL_CAPACITY;
    if (bswm_configuration != NULL_PTR)
    {
        for (uint16 i = 0u; i < bswm_configuration->channel_count; ++i)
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
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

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
    if ((bswm_configuration != NULL_PTR) && (RequestedMode <= COMM_FULL_COMMUNICATION))
    {
        for (uint16 i = 0u; (i < COMM_CHANNEL_CAPACITY) && (i < bswm_configuration->channel_count); ++i)
        {
            if (Network == bswm_configuration->channels[i])
            {
                bswm_ports[i].mode = RequestedMode;
                if (bswm_configuration->action != NULL_PTR)
                {
                    ++bswm_ports[i].postponed;
                    if (!processing)
                    {
                        processing = (boolean)TRUE;
                        owner      = (boolean)TRUE;
                    }
                }
                break;
            }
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
#if (ECU_CANNM_ENABLED == STD_ON) && (ECU_OSEKNM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_SetNmRxDisabled(NetworkHandleType Network, boolean stop_rx)
{
    if (OsekNm_HasChannel(Network))
    {
        OsekNm_SetRxDisabled(Network, stop_rx);
    }
    else
    {
        CanNm_SetRxDisabled(Network, stop_rx);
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

#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_ApplyNmTxControl(
    uint16            slot,
    NetworkHandleType Network,
    boolean           stop_tx,
    boolean           change,
    void (*failed)(NetworkHandleType Network))
{
    if (change)
    {
        const Std_ReturnType status = stop_tx ? Nm_DisableCommunication(Network) : Nm_EnableCommunication(Network);
        if (status == E_OK)
        {
            SchM_Enter_BswM_BSWM_STATE();
            bswm_ports[slot].nm_disabled = stop_tx;
            SchM_Exit_BswM_BSWM_STATE();
        }
        else if (failed != NULL_PTR)
        {
            failed(Network);
        }
        else
        {
            /* No optional error observer. */
        }
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#else
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
static BSWM_SEC_CODE void
BswM_ApplyNmTxControl(
    uint16            slot,
    NetworkHandleType Network,
    boolean           stop_tx,
    boolean           change,
    void (*failed)(NetworkHandleType Network))
{
    (void)slot;
    (void)Network;
    (void)stop_tx;
    (void)change;
    (void)failed;
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif

#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"
BSWM_SEC_CODE void
BswM_Dcm_CommunicationMode_CurrentState(NetworkHandleType Network, Dcm_CommunicationModeType RequestedMode)
{
    const boolean stop_tx                     = (RequestedMode & 1u) != 0u;
    const boolean stop_rx                     = (RequestedMode & 2u) != 0u;
    boolean       change                      = FALSE;
    void (*failed)(NetworkHandleType Network) = NULL_PTR;
    SchM_Enter_BswM_BSWM_STATE();
    const uint16 slot = BswM_Network(Network);
    if (slot < COMM_CHANNEL_CAPACITY)
    {
        change = bswm_ports[slot].nm_disabled != stop_tx;
        failed = bswm_configuration->action_failed;
    }
    SchM_Exit_BswM_BSWM_STATE();
    if ((slot < COMM_CHANNEL_CAPACITY) && (RequestedMode <= 11u))
    {
        /* The generator validates one CAN channel with Rx group 0 and Tx group 1. */
        if ((RequestedMode < 4u) || (RequestedMode >= 8u))
        {
            if (stop_tx)
            {
                Com_IpduGroupStop(1u);
            }
            else
            {
                Com_IpduGroupStart(1u, FALSE);
            }
            if (stop_rx)
            {
                Com_IpduGroupStop(0u);
            }
            else
            {
                Com_IpduGroupStart(0u, FALSE);
                Com_EnableReceptionDM(0u);
            }
        }
        if (RequestedMode >= 4u)
        {
            BswM_SetNmRxDisabled(Network, stop_rx);
            BswM_ApplyNmTxControl(slot, Network, stop_tx, change, failed);
        }
    }
}
#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"
#endif
