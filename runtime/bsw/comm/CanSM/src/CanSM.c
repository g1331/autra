/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanSM.c
 *  @module    CanSM  (BSW / Communication)
 *  @brief     CAN controller communication modes and bus-off recovery for
 *             configured networks. CANSM_STATE serializes recovery and mode
 *             transitions for each configured network.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanSM.h"
#include "CanSM_Cfg.h"
#include "BswM_CanSM.h"
#include "ComM.h"
#include "Det.h"
#include "SchM_CanSM.h"
#if (CANSM_PNC_SUPPORT == STD_ON)
#include "CanNm.h"
#endif

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

#if (CANSM_PNC_SUPPORT == STD_ON)
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> CanNm.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> CanNm.h: incompatible AUTOSAR release"
#endif
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANSM_AR_RELEASE_MAJOR_VERSION) || !defined(CANSM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> CanSM.h: missing AUTOSAR release"
#elif (CANSM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> CanSM.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANSM_AR_RELEASE_MAJOR_VERSION) || !defined(CANSM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> CanSM_Cfg.h: missing AUTOSAR release"
#elif (CANSM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> CanSM_Cfg.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(BSWM_AR_RELEASE_MAJOR_VERSION) || !defined(BSWM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> BswM_CanSM.h: missing AUTOSAR release"
#elif (BSWM_AR_RELEASE_MAJOR_VERSION != 4U) || (BSWM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> BswM_CanSM.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMM_AR_RELEASE_MAJOR_VERSION) || !defined(COMM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> ComM.h: missing AUTOSAR release"
#elif (COMM_AR_RELEASE_MAJOR_VERSION != 4U) || (COMM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> ComM.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> Det.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> SchM_CanSM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> SchM_CanSM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define CANSM_SID_INIT                 0x00u
#define CANSM_SID_REQUEST              0x02u
#define CANSM_SID_GET                  0x03u
#define CANSM_SID_BUS_OFF              0x04u
#define CANSM_SID_MAIN                 0x05u
#define CANSM_SID_INDICATION           0x07u
#define CANSM_SID_TRCV                 0x09u
#define CANSM_SID_CHECK_WUF            0x0Au
#define CANSM_E_PARAM_TRANSCEIVER      0x05u
#define CANSM_SID_DEINIT               0x14u
#define CANSM_SID_TIMEOUT              0x0Bu
#define CANSM_SID_BAUD                 0x0Du
#define CANSM_SID_PASSIVE              0x13u
#define CANSM_SID_CTRL_PN              0x15u
#define CANSM_SID_GET_BOR_COUNT        0x80u /**< Project-specific recovery observation API. */
#define CANSM_E_UNINIT                 0x01u
#define CANSM_E_PARAM_POINTER          0x02u
#define CANSM_E_INVALID_NETWORK_HANDLE 0x03u
#define CANSM_E_PARAM_CONTROLLER       0x04u
#define CANSM_BUS_OFF_COUNT_MAX        255u
#define CANSM_MAX_STEPS                6u /**< Bound synchronous transitions within one scheduled call. */

#define CANSM_E_NOT_IN_NO_COM        0x0Bu
#define CANSM_E_MODE_REQUEST_TIMEOUT 0x0Au

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    CANSM_SHUTDOWN,
    CANSM_SLEEP,
    CANSM_NORMAL,
    CANSM_STANDBY,
    CANSM_PRE_FULL,
    CANSM_NO,
    CANSM_WAKE,
    CANSM_START,
    CANSM_FULL,
    CANSM_SILENT,
    CANSM_BOR_STOP,
    CANSM_BOR_START,
    CANSM_BOR_WAIT,
    CANSM_TX_STOP,
    CANSM_TX_START,
    CANSM_BR_STOP,
    CANSM_BR_START,
    CANSM_BR_END
} CanSM_PhaseType;

typedef struct
{
    Can_ControllerStateType mode;     /**< Confirmed target or CanIf bus-off readback. */
    Can_ControllerStateType target;   /**< Pending request, UNINIT when idle. */
    uint32                  wait;     /**< Main cycles until the next request. */
    boolean                 armed;    /**< Only a pending request accepts an indication. */
    uint8                   repeats;  /**< Repetitions since the last timeout report. */
    uint32                  revision; /**< Detect a concurrent indication during a bus-off lookup. */
} CanSM_ControllerType;

typedef struct
{
    uint32          trcv_wait;       /**< Cycles until the next transceiver attempt. */
    uint16          trcv_repeats;    /**< Consecutive retries in this phase. */
    boolean         trcv_pending;    /**< Waiting for the requested phase's mode. */
    boolean         trcv_done;       /**< Matching indication received since submission. */
    CanSM_PhaseType phase;           /**< Main function owns phase changes. */
    ComM_ModeType   requested;       /**< Latest accepted request, valid when requested_once. */
    ComM_ModeType   indicated;       /**< Current externally observable mode. */
    boolean         requested_once;  /**< Init is not a ComM request. */
    boolean         ready;           /**< Initial PRE_NOCOM completed. */
    boolean         checking;        /**< Waiting for TxEnsured or confirmation. */
    boolean         change;          /**< Baud rate request queued. */
    boolean         timeout;         /**< Tx timeout queued. */
    boolean         silent_bor;      /**< Return to SILENT after a restart. */
    uint16          baud;            /**< Requested baud rate configuration ID. */
    uint32          remaining;       /**< BOR delay or TxEnsured ticks. */
    uint8           bus_off_count;   /**< Consecutive incidents, saturating. */
    uint8           pending_bus_off; /**< Incidents awaiting main function processing. */
} CanSM_StateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanSM_MemMap.h"
static CANSM_SEC_VAR_CLEARED const CanSM_ConfigType *sm_config; /**< Selected at startup. */
static CANSM_SEC_VAR_CLEARED CanSM_StateType
    sm_states[CANSM_NETWORK_CAPACITY]; /**< CANSM_STATE protects all fields; Init resets. */
/** CANSM_STATE protects controller records and ECU mode. Init clears both. */
static CANSM_SEC_VAR_CLEARED CanSM_ControllerType sm_controllers[CANSM_CONTROLLER_CAPACITY];
static CANSM_SEC_VAR_CLEARED boolean sm_passive; /**< CANSM_STATE protects ECU passive mode, reset by Init. */
#define CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanSM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> CanSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> CanSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
static CANSM_SEC_CODE void
CanSM_Report(uint8 service, uint8 error)
{
    if ((CANSM_DEV_ERROR_DETECT == STD_ON) && (error != 0u))
    {
        (void)Det_ReportError(CANSM_MODULE_ID, 0u, service, error);
    }
}

static CANSM_SEC_CODE uint32
CanSM_Prv_ControllerEnd(const CanSM_NetworkType *net)
{
    return (uint32)net->first + net->count;
}

/* Caller holds CANSM_STATE. Resolve the controller and its owner in one lookup. */
static CANSM_SEC_CODE uint16
CanSM_Network(uint8 handle, uint16 *controller, uint8 *error)
{
    uint16 slot = CANSM_NETWORK_CAPACITY;
    if (sm_config == NULL_PTR)
    {
        *error = CANSM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i)
        {
            const CanSM_NetworkType *net = &sm_config->networks[i];
            if (controller == NULL_PTR)
            {
                if (handle == net->network)
                {
                    slot = i;
                }
            }
            else
            {
                for (uint32 j = net->first; (j < CANSM_CONTROLLER_CAPACITY) && (j < CanSM_Prv_ControllerEnd(net)); ++j)
                {
                    if (sm_config->controllers[j] == handle)
                    {
                        *controller = (uint16)j;
                        slot        = i;
                        break;
                    }
                }
            }
            if (slot < CANSM_NETWORK_CAPACITY)
            {
                break;
            }
        }
        if (slot == CANSM_NETWORK_CAPACITY)
        {
            *error = (controller != NULL_PTR) ? CANSM_E_PARAM_CONTROLLER : CANSM_E_INVALID_NETWORK_HANDLE;
        }
    }
    return slot;
}

static CANSM_SEC_CODE void
CanSM_Event(const CanSM_NetworkType *net, Dem_EventIdType event, Dem_EventStatusType status)
{
    if ((net->report != NULL_PTR) && (event != 0u))
    {
        /* Dem may reject a disabled event. Recovery must still proceed. */
        (void)net->report(event, status);
    }
}

/* Record the request before calling CanIf, which can indicate synchronously. */
static CANSM_SEC_CODE boolean
CanSM_RequestController(
    const CanSM_ConfigType  *cfg,
    const CanSM_NetworkType *net,
    uint32                   index,
    Can_ControllerStateType  mode)
{
    boolean issue   = FALSE;
    boolean expired = FALSE;
    SchM_Enter_CanSM_CANSM_STATE();
    CanSM_ControllerType *cc = &sm_controllers[index];
    if (cc->mode == mode)
    {
        cc->target = CAN_CS_UNINIT;
        cc->armed  = FALSE;
    }
    else if (cc->target != mode)
    {
        cc->target  = mode;
        cc->repeats = 0u;
        issue       = TRUE;
    }
    else
    {
        if (cc->wait > 0u)
        {
            --cc->wait;
        }
        if (cc->wait == 0u)
        {
            issue = TRUE;
            if (cc->repeats >= cfg->retry_max)
            {
                expired     = TRUE;
                cc->repeats = 0u;
            }
            else
            {
                ++cc->repeats;
            }
        }
    }
    if (issue)
    {
        cc->wait  = cfg->retry_ticks;
        cc->armed = TRUE;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    if (expired)
    {
        (void)Det_ReportRuntimeError(CANSM_MODULE_ID, 0u, CANSM_SID_MAIN, CANSM_E_MODE_REQUEST_TIMEOUT);
        CanSM_Event(net, net->timeout_event, DEM_EVENT_STATUS_PREFAILED);
    }
    if (issue)
    {
        if (CanIf_SetControllerMode(cfg->controllers[index], mode) != E_OK)
        {
            SchM_Enter_CanSM_CANSM_STATE();
            cc->wait  = 0u;
            cc->armed = FALSE;
            SchM_Exit_CanSM_CANSM_STATE();
        }
    }
    SchM_Enter_CanSM_CANSM_STATE();
    const boolean reached = cc->mode == mode;
    SchM_Exit_CanSM_CANSM_STATE();
    return reached;
}

static CANSM_SEC_CODE boolean
CanSM_Controllers(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, Can_ControllerStateType mode)
{
    boolean done = TRUE;
    for (uint32 i = net->first; (i < CANSM_CONTROLLER_CAPACITY) && (i < CanSM_Prv_ControllerEnd(net)); ++i)
    {
        if (!CanSM_RequestController(cfg, net, i, mode))
        {
            done = FALSE;
        }
    }
    return done;
}

static CANSM_SEC_CODE boolean
CanSM_Pdu(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanIf_PduModeType mode)
{
    boolean done = TRUE;
    for (uint32 i = net->first; i < CanSM_Prv_ControllerEnd(net); ++i)
    {
        if (CanIf_SetPduMode(cfg->controllers[i], mode) != E_OK)
        {
            done = FALSE;
        }
    }
    return done;
}

static CANSM_SEC_CODE boolean
CanSM_Baud(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, uint16 baud)
{
    boolean done = TRUE;
    for (uint32 i = net->first; i < CanSM_Prv_ControllerEnd(net); ++i)
    {
        if (CanIf_SetBaudrate(cfg->controllers[i], baud) != E_OK)
        {
            done = FALSE;
        }
    }
    return done;
}

static CANSM_SEC_CODE void
CanSM_Phase(CanSM_StateType *state, CanSM_PhaseType phase)
{
    SchM_Enter_CanSM_CANSM_STATE();
    state->phase = phase;
    SchM_Exit_CanSM_CANSM_STATE();
}

static CANSM_SEC_CODE void
CanSM_Online(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanSM_StateType *state, boolean recovered)
{
    SchM_Enter_CanSM_CANSM_STATE();
    const CanIf_PduModeType mode = sm_passive ? CANIF_TX_OFFLINE_ACTIVE : CANIF_ONLINE;
    SchM_Exit_CanSM_CANSM_STATE();
    if (CanSM_Pdu(cfg, net, mode))
    {
        SchM_Enter_CanSM_CANSM_STATE();
        const boolean publish = state->pending_bus_off == 0u;
        if (publish)
        {
            state->phase      = CANSM_FULL;
            state->indicated  = COMM_FULL_COMMUNICATION;
            state->remaining  = net->tx_ensured_time;
            state->checking   = TRUE;
            state->silent_bor = FALSE;
        }
        SchM_Exit_CanSM_CANSM_STATE();
        if (publish)
        {
            if (recovered)
            {
                BswM_CanSM_CurrentState(net->network, CANSM_BSWM_FULL_COMMUNICATION);
            }
            ComM_BusSM_ModeIndication(net->network, COMM_FULL_COMMUNICATION);
            if (!recovered)
            {
                BswM_CanSM_CurrentState(net->network, CANSM_BSWM_FULL_COMMUNICATION);
            }
        }
    }
}

static CANSM_SEC_CODE void
CanSM_Silent(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanSM_StateType *state)
{
    BswM_CanSM_CurrentState(net->network, CANSM_BSWM_SILENT_COMMUNICATION);
    if (CanSM_Pdu(cfg, net, CANIF_TX_OFFLINE))
    {
        SchM_Enter_CanSM_CANSM_STATE();
        state->phase     = CANSM_SILENT;
        state->change    = FALSE;
        state->timeout   = FALSE;
        state->indicated = COMM_SILENT_COMMUNICATION;
        SchM_Exit_CanSM_CANSM_STATE();
        ComM_BusSM_ModeIndication(net->network, COMM_SILENT_COMMUNICATION);
    }
}

static CANSM_SEC_CODE void
CanSM_Fault(const CanSM_NetworkType *net, CanSM_StateType *state, uint8 faults)
{
    SchM_Enter_CanSM_CANSM_STATE();
    const boolean silent = (state->phase == CANSM_SILENT) ||
        (state->silent_bor && ((state->phase == CANSM_BOR_START) || (state->phase == CANSM_BOR_STOP)));
    state->silent_bor = silent;
    state->phase      = CANSM_BOR_STOP;
    state->indicated  = COMM_SILENT_COMMUNICATION;
    for (uint8 i = 0u; i < faults; ++i)
    {
        if (state->bus_off_count < CANSM_BUS_OFF_COUNT_MAX)
        {
            ++state->bus_off_count;
        }
    }
    const uint32 delay = (state->bus_off_count >= net->l2_threshold) ? net->l2_time : net->l1_time;
    SchM_Exit_CanSM_CANSM_STATE();
    uint8 extra = 0u;
    if (!silent)
    {
        BswM_CanSM_CurrentState(net->network, CANSM_BSWM_BUS_OFF);
        ComM_BusSM_ModeIndication(net->network, COMM_SILENT_COMMUNICATION);
        if (net->delay != NULL_PTR)
        {
            net->delay(net->network, &extra);
        }
    }
    for (uint8 i = 0u; i < faults; ++i)
    {
        CanSM_Event(net, net->bus_off_event, DEM_EVENT_STATUS_PREFAILED);
    }
    SchM_Enter_CanSM_CANSM_STATE();
    state->remaining = delay + extra;
    SchM_Exit_CanSM_CANSM_STATE();
}

static CANSM_SEC_CODE void
CanSM_Check(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanSM_StateType *state, uint32 remaining)
{
    boolean passed = remaining == 0u;
    if (net->polling)
    {
        passed = TRUE;
        for (uint32 i = net->first; i < CanSM_Prv_ControllerEnd(net); ++i)
        {
            if (CanIf_GetTxConfirmationState(cfg->controllers[i]) != CANIF_TX_RX_NOTIFICATION)
            {
                passed = FALSE;
            }
        }
    }
    if (passed)
    {
        SchM_Enter_CanSM_CANSM_STATE();
        state->checking      = FALSE;
        state->bus_off_count = 0u;
        SchM_Exit_CanSM_CANSM_STATE();
        CanSM_Event(net, net->bus_off_event, DEM_EVENT_STATUS_PASSED);
    }
}

static CANSM_SEC_CODE void
CanSM_No(const CanSM_NetworkType *net, CanSM_StateType *state)
{
    SchM_Enter_CanSM_CANSM_STATE();
    state->ready         = TRUE;
    state->phase         = CANSM_NO;
    state->indicated     = COMM_NO_COMMUNICATION;
    const boolean notify = state->requested_once && (state->requested == COMM_NO_COMMUNICATION);
    SchM_Exit_CanSM_CANSM_STATE();
    if (notify)
    {
        ComM_BusSM_ModeIndication(net->network, COMM_NO_COMMUNICATION);
    }
}

static CANSM_SEC_CODE void
CanSM_Transition(
    const CanSM_ConfigType  *cfg,
    const CanSM_NetworkType *net,
    CanSM_StateType         *state,
    const CanSM_StateType   *s)
{
    if (s->requested == COMM_NO_COMMUNICATION)
    {
        BswM_CanSM_CurrentState(net->network, CANSM_BSWM_NO_COMMUNICATION);
        SchM_Enter_CanSM_CANSM_STATE();
        state->phase   = CANSM_SHUTDOWN;
        state->timeout = FALSE;
        state->change  = FALSE;
        SchM_Exit_CanSM_CANSM_STATE();
    }
    else if ((s->requested == COMM_SILENT_COMMUNICATION) && (s->phase != CANSM_SILENT))
    {
        CanSM_Silent(cfg, net, state);
    }
    else if ((s->requested == COMM_FULL_COMMUNICATION) && (s->phase != CANSM_FULL))
    {
        CanSM_Online(cfg, net, state, FALSE);
    }
    else if (s->phase == CANSM_FULL)
    {
        if (s->checking)
        {
            CanSM_Check(cfg, net, state, s->remaining);
        }
        else if (s->change)
        {
            SchM_Enter_CanSM_CANSM_STATE();
            state->change = FALSE;
            SchM_Exit_CanSM_CANSM_STATE();
            BswM_CanSM_CurrentState(net->network, CANSM_BSWM_CHANGE_BAUDRATE);
            const boolean direct = CanSM_Baud(cfg, net, s->baud);
            CanSM_Phase(state, direct ? CANSM_BR_END : CANSM_BR_STOP);
        }
        else if (s->timeout)
        {
            SchM_Enter_CanSM_CANSM_STATE();
            state->timeout = FALSE;
            state->phase   = CANSM_TX_STOP;
            SchM_Exit_CanSM_CANSM_STATE();
        }
        else
        { /* Stable FULL. */
        }
    }
    else
    { /* Stable SILENT. */
    }
}

static CANSM_SEC_CODE void
CanSM_Recover(
    const CanSM_ConfigType  *cfg,
    const CanSM_NetworkType *net,
    CanSM_StateType         *state,
    const CanSM_StateType   *s)
{
    switch (s->phase)
    {
        case CANSM_BOR_STOP:
            if (CanSM_Controllers(cfg, net, CAN_CS_STOPPED))
            {
                CanSM_Phase(state, CANSM_BOR_START);
            }
            break;
        case CANSM_BOR_START:
            if (CanSM_Controllers(cfg, net, CAN_CS_STARTED))
            {
                if (!s->silent_bor && (s->requested == COMM_SILENT_COMMUNICATION))
                {
                    CanSM_Silent(cfg, net, state);
                }
                else if (CanSM_Pdu(cfg, net, CANIF_TX_OFFLINE))
                {
                    CanSM_Phase(state, s->silent_bor ? CANSM_SILENT : CANSM_BOR_WAIT);
                }
                else
                {
                    /* Retry the PDU request on the next scheduled call. */
                }
            }
            break;
        case CANSM_BOR_WAIT:
            if (s->requested == COMM_SILENT_COMMUNICATION)
            {
                CanSM_Silent(cfg, net, state);
            }
            else if (s->remaining == 0u)
            {
                CanSM_Online(cfg, net, state, TRUE);
            }
            else
            {
                /* Observe the selected recovery delay. */
            }
            break;
        default: /* No recovery in progress. */
            break;
    }
}

static CANSM_SEC_CODE void
CanSM_Restart(
    const CanSM_ConfigType  *cfg,
    const CanSM_NetworkType *net,
    CanSM_StateType         *state,
    const CanSM_StateType   *s)
{
    /* Parent transitions also apply inside FULL and SILENT bus-off recovery.
     * CHANGE_BAUDRATE evaluates the latest request only at its own exit. */
    if ((s->phase != CANSM_BR_STOP) && (s->phase != CANSM_BR_START) && (s->requested == COMM_NO_COMMUNICATION))
    {
        CanSM_Transition(cfg, net, state, s);
    }
    else
    {
        switch (s->phase)
        {
            case CANSM_TX_STOP:
                if (CanSM_Controllers(cfg, net, CAN_CS_STOPPED))
                {
                    CanSM_Phase(state, CANSM_TX_START);
                }
                break;
            case CANSM_TX_START:
                if (CanSM_Controllers(cfg, net, CAN_CS_STARTED))
                {
                    if (s->requested == COMM_SILENT_COMMUNICATION)
                    {
                        CanSM_Silent(cfg, net, state);
                    }
                    else
                    {
                        SchM_Enter_CanSM_CANSM_STATE();
                        const CanIf_PduModeType mode = sm_passive ? CANIF_TX_OFFLINE_ACTIVE : CANIF_ONLINE;
                        SchM_Exit_CanSM_CANSM_STATE();
                        if (CanSM_Pdu(cfg, net, mode))
                        {
                            CanSM_Phase(state, CANSM_FULL);
                        }
                    }
                }
                break;
            case CANSM_BR_STOP:
                if (CanSM_Controllers(cfg, net, CAN_CS_STOPPED))
                {
                    ComM_BusSM_ModeIndication(net->network, COMM_NO_COMMUNICATION);
                    /* Figure 7.10 requires restart even on rejection. The driver
                     * keeps its last valid bit rate when the ID is unknown. */
                    (void)CanSM_Baud(cfg, net, s->baud);
                    CanSM_Phase(state, CANSM_BR_START);
                }
                break;
            case CANSM_BR_START:
                if (CanSM_Controllers(cfg, net, CAN_CS_STARTED))
                {
                    CanSM_Phase(state, CANSM_BR_END);
                }
                break;
            default:
                CanSM_Recover(cfg, net, state, s);
                break;
        }
    }
}

/* SWS_CanSM_00472–00479, 00483–00486. Only the main function advances the phase. */
static CANSM_SEC_CODE void
CanSM_Transceiver(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanSM_StateType *state)
{
    const CanSM_TransceiverType *binding = net->transceiver;
    SchM_Enter_CanSM_CANSM_STATE();
    const CanSM_PhaseType      phase = state->phase;
    const CanTrcv_TrcvModeType mode  = (phase == CANSM_STANDBY) ? CANTRCV_TRCVMODE_STANDBY : CANTRCV_TRCVMODE_NORMAL;
    if (state->trcv_wait != 0u)
    {
        --state->trcv_wait;
    }
    const boolean issue   = (binding != NULL_PTR) && !state->trcv_done && (state->trcv_wait == 0u);
    boolean       expired = FALSE;
    if (issue)
    {
        expired             = state->trcv_repeats > cfg->retry_max;
        state->trcv_repeats = expired ? 1u : (uint16)(state->trcv_repeats + 1u);
        state->trcv_pending = TRUE;
        state->trcv_wait    = cfg->retry_ticks;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    if (expired)
    {
        (void)Det_ReportRuntimeError(CANSM_MODULE_ID, 0u, CANSM_SID_MAIN, CANSM_E_MODE_REQUEST_TIMEOUT);
        CanSM_Event(net, net->timeout_event, DEM_EVENT_STATUS_PREFAILED);
    }
    if (issue)
    {
        if (binding->set_mode(binding->id, mode) != E_OK)
        {
            SchM_Enter_CanSM_CANSM_STATE();
            state->trcv_wait    = 0u;
            state->trcv_pending = FALSE;
            state->trcv_done    = FALSE;
            SchM_Exit_CanSM_CANSM_STATE();
        }
    }
    SchM_Enter_CanSM_CANSM_STATE();
    const boolean done = (binding == NULL_PTR) || state->trcv_done;
    if (done)
    {
        state->trcv_repeats = 0u;
        state->trcv_wait    = 0u;
        state->trcv_done    = FALSE;
        state->trcv_pending = FALSE;
        if (phase != CANSM_STANDBY)
        {
            state->phase = (phase == CANSM_NORMAL) ? CANSM_STANDBY : CANSM_WAKE;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    if (done && (phase == CANSM_STANDBY))
    {
        CanSM_No(net, state);
    }
}

static CANSM_SEC_CODE void
CanSM_Step(const CanSM_ConfigType *cfg, const CanSM_NetworkType *net, CanSM_StateType *state, const CanSM_StateType *s)
{
    switch (s->phase)
    {
        case CANSM_SHUTDOWN:
            if (CanSM_Controllers(cfg, net, CAN_CS_STOPPED))
            {
                CanSM_Phase(state, CANSM_SLEEP);
            }
            break;
        case CANSM_SLEEP:
            if (CanSM_Controllers(cfg, net, CAN_CS_SLEEP))
            {
                CanSM_Phase(state, CANSM_NORMAL);
            }
            break;
        case CANSM_NORMAL:
        case CANSM_STANDBY:
        case CANSM_PRE_FULL:
            CanSM_Transceiver(cfg, net, state);
            break;
        case CANSM_NO:
            if (s->requested == COMM_FULL_COMMUNICATION)
            {
                CanSM_Phase(state, CANSM_PRE_FULL);
            }
            break;
        case CANSM_WAKE:
            if (CanSM_Controllers(cfg, net, CAN_CS_STOPPED))
            {
                CanSM_Phase(state, CANSM_START);
            }
            break;
        case CANSM_START:
            if (CanSM_Controllers(cfg, net, CAN_CS_STARTED))
            {
                CanSM_Transition(cfg, net, state, s);
            }
            break;
        case CANSM_SILENT:
        case CANSM_FULL:
        case CANSM_BR_END:
            CanSM_Transition(cfg, net, state, s);
            break;
        default:
            CanSM_Restart(cfg, net, state, s);
            break;
    }
}

/* SWS_CanSM_00500, 00600: late faults during shutdown must not reset mode waits. */
static CANSM_SEC_CODE boolean
CanSM_BusOffActive(CanSM_PhaseType phase)
{
    return (phase != CANSM_NO) && (phase != CANSM_SHUTDOWN) && (phase != CANSM_SLEEP) && (phase != CANSM_NORMAL) &&
        (phase != CANSM_STANDBY) && (phase != CANSM_PRE_FULL) && (phase != CANSM_WAKE) && (phase != CANSM_START);
}

static CANSM_SEC_CODE void
CanSM_RunNetwork(const CanSM_ConfigType *cfg, uint16 slot)
{
    CanSM_StateType         *state = &sm_states[slot];
    const CanSM_NetworkType *net   = &cfg->networks[slot];
    SchM_Enter_CanSM_CANSM_STATE();
    const uint8 faults     = state->pending_bus_off;
    state->pending_bus_off = 0u;
    if (state->remaining != 0u)
    {
        --state->remaining;
    }
    const boolean active = CanSM_BusOffActive(state->phase);
    SchM_Exit_CanSM_CANSM_STATE();
    if ((faults != 0u) && active)
    {
        CanSM_Fault(net, state, faults);
    }
    /* At most one chain of immediate transitions. Never repeat a pending request in a tick. */
    for (uint8 step = 0u; step < CANSM_MAX_STEPS; ++step)
    {
        SchM_Enter_CanSM_CANSM_STATE();
        const CanSM_StateType s = *state;
        SchM_Exit_CanSM_CANSM_STATE();
        CanSM_Step(cfg, net, state, &s);
        SchM_Enter_CanSM_CANSM_STATE();
        const boolean stop = (s.phase == state->phase) || (state->phase == CANSM_FULL) ||
            (state->phase == CANSM_SILENT) || (state->phase == CANSM_NO);
        SchM_Exit_CanSM_CANSM_STATE();
        if (stop)
        {
            break;
        }
    }
}

/* SWS_CanSM_00399, SWS_CanSM_00400. Require an unambiguous network for each bound transceiver ID. */
static CANSM_SEC_CODE boolean
CanSM_ValidTransceiver(const CanSM_NetworkType *networks, uint16 index)
{
    const CanSM_TransceiverType *trcv  = networks[index].transceiver;
    boolean                      valid = trcv->set_mode != NULL_PTR;
    for (uint16 j = 0u; valid && (j < index); ++j)
    {
        const CanSM_TransceiverType *other = networks[j].transceiver;
        valid                              = (other == NULL_PTR) || (other->id != trcv->id);
    }
    return valid;
}

static CANSM_SEC_CODE boolean
CanSM_Valid(const CanSM_ConfigType *cfg)
{
    boolean valid = (cfg != NULL_PTR) && (cfg->network_count == CANSM_NETWORK_CAPACITY) &&
        (cfg->networks != NULL_PTR) && (cfg->controllers != NULL_PTR);
    uint32 next = 0u;
    for (uint16 i = 0u; valid && (i < CANSM_NETWORK_CAPACITY); ++i)
    {
        const CanSM_NetworkType *net = &cfg->networks[i];
        valid                        = (net->first == next) && (net->count != 0u);
        if (valid && (net->transceiver != NULL_PTR))
        {
            valid = CanSM_ValidTransceiver(cfg->networks, i);
        }
        if (valid)
        {
            next += net->count;
        }
    }
    return valid && (next == CANSM_CONTROLLER_CAPACITY);
}

#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
CANSM_SEC_CODE void
CanSM_Init(const CanSM_ConfigType *ConfigPtr)
{
    if (!CanSM_Valid(ConfigPtr))
    {
        CanSM_Report(CANSM_SID_INIT, CANSM_E_PARAM_POINTER);
    }
    else
    {
        SchM_Enter_CanSM_CANSM_STATE();
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i)
        {
            sm_states[i] = (CanSM_StateType){.phase = CANSM_SHUTDOWN};
        }
        sm_passive = FALSE;
        for (uint16 i = 0u; i < CANSM_CONTROLLER_CAPACITY; ++i)
        {
            sm_controllers[i] = (CanSM_ControllerType){.mode = CAN_CS_STOPPED};
        }
        sm_config = ConfigPtr;
        SchM_Exit_CanSM_CANSM_STATE();
    }
}

CANSM_SEC_CODE Std_ReturnType
CanSM_RequestComMode(NetworkHandleType network, ComM_ModeType comm_mode)
{
    uint8          error  = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, NULL_PTR, &error);
    if (slot < CANSM_NETWORK_CAPACITY)
    {
        if (sm_states[slot].ready &&
            ((comm_mode == COMM_FULL_COMMUNICATION) || (comm_mode == COMM_NO_COMMUNICATION) ||
             (comm_mode == COMM_SILENT_COMMUNICATION)))
        {
            sm_states[slot].requested_once = TRUE;
            sm_states[slot].requested      = comm_mode;
            result                         = E_OK;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_REQUEST, error);
    return result;
}

CANSM_SEC_CODE Std_ReturnType
CanSM_GetCurrentComMode(NetworkHandleType network, ComM_ModeType *comm_mode_ptr)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, NULL_PTR, &error);
    if (slot < CANSM_NETWORK_CAPACITY)
    {
        if (comm_mode_ptr != NULL_PTR)
        {
            *comm_mode_ptr = sm_states[slot].indicated;
        }
        else
        {
            error = CANSM_E_PARAM_POINTER;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_GET, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

CANSM_SEC_CODE void
CanSM_ControllerModeIndication(uint8 ControllerId, Can_ControllerStateType ControllerMode)
{
    uint8  error = 0u;
    uint16 index = CANSM_CONTROLLER_CAPACITY;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16            slot   = CanSM_Network(ControllerId, &index, &error);
    const CanSM_ConfigType *config = sm_config;
    if ((slot < CANSM_NETWORK_CAPACITY) && (index < CANSM_CONTROLLER_CAPACITY))
    {
        CanSM_ControllerType *cc       = &sm_controllers[index];
        const uint32          revision = cc->revision;
        SchM_Exit_CanSM_CANSM_STATE();
        /* SWS_CanSM_00638: preserve real unsolicited changes, including wakeup, but
         * never replace a newer indication with a delayed notification. */
        Can_ControllerStateType actual = CAN_CS_UNINIT;
        const Std_ReturnType    result = CanIf_GetControllerMode(ControllerId, &actual);
        SchM_Enter_CanSM_CANSM_STATE();
        if ((sm_config == config) && (cc->revision == revision) && (result == E_OK) && (ControllerMode == actual) &&
            (actual != CAN_CS_UNINIT) && (cc->armed || (cc->target != actual)))
        {
            cc->mode = actual;
            ++cc->revision;
            if (cc->target == actual)
            {
                cc->armed  = FALSE;
                cc->target = CAN_CS_UNINIT;
            }
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_INDICATION, error);
}

/* SWS_CanSM_00400, 00401, 00417, 00418. Caller holds CANSM_STATE. */
static CANSM_SEC_CODE uint16
CanSM_TrcvNetwork(uint8 id, uint8 *error)
{
    uint16 slot = CANSM_NETWORK_CAPACITY;
    if (sm_config == NULL_PTR)
    {
        *error = CANSM_E_UNINIT;
    }
    else
    {
        *error = CANSM_E_PARAM_TRANSCEIVER;
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i)
        {
            const CanSM_TransceiverType *binding = sm_config->networks[i].transceiver;
            if ((binding != NULL_PTR) && (binding->id == id))
            {
                *error = 0u;
                slot   = i;
                break;
            }
        }
    }
    return slot;
}

CANSM_SEC_CODE void
CanSM_TransceiverModeIndication(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode)
{
    uint8 error;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_TrcvNetwork(TransceiverId, &error);
    if (slot < CANSM_NETWORK_CAPACITY)
    {
        /* SWS_CanSM_00399: integration owns SLEEP. Only the requested mode completes the wait. */
        CanSM_StateType           *state = &sm_states[slot];
        const CanTrcv_TrcvModeType expected =
            (state->phase == CANSM_STANDBY) ? CANTRCV_TRCVMODE_STANDBY : CANTRCV_TRCVMODE_NORMAL;
        if (state->trcv_pending && (TransceiverMode == expected))
        {
            state->trcv_done = TRUE;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_TRCV, error);
}

CANSM_SEC_CODE void
CanSM_CheckTransceiverWakeFlagIndication(uint8 Transceiver)
{
    /* SWS_CanSM_00416: a non-PN network never issues a wake flag request. */
    uint8 error;
    SchM_Enter_CanSM_CANSM_STATE();
    (void)CanSM_TrcvNetwork(Transceiver, &error);
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_CHECK_WUF, error);
}

CANSM_SEC_CODE void
CanSM_ControllerBusOff(uint8 ControllerId)
{
    uint8  error    = 0u;
    uint32 revision = 0u;
    uint16 index    = CANSM_CONTROLLER_CAPACITY;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(ControllerId, &index, &error);
    if ((slot < CANSM_NETWORK_CAPACITY) && (index < CANSM_CONTROLLER_CAPACITY))
    {
        CanSM_StateType *state = &sm_states[slot];
        revision               = sm_controllers[index].revision;
        if (CanSM_BusOffActive(state->phase) && (state->pending_bus_off < CANSM_BUS_OFF_COUNT_MAX))
        {
            ++state->pending_bus_off;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_BUS_OFF, error);
    if ((slot < CANSM_NETWORK_CAPACITY) && (index < CANSM_CONTROLLER_CAPACITY))
    {
        /* CanIf has already disabled transmission. A delayed bus-off indication
         * can arrive after restart, so resolve the actual mode without inventing
         * a STOPPED transition or replacing a concurrent mode indication. */
        Can_ControllerStateType actual;
        if (CanIf_GetControllerMode(ControllerId, &actual) == E_OK)
        {
            SchM_Enter_CanSM_CANSM_STATE();
            if ((sm_config != NULL_PTR) && CanSM_BusOffActive(sm_states[slot].phase) &&
                (sm_controllers[index].revision == revision))
            {
                ++sm_controllers[index].revision;
                sm_controllers[index].mode   = actual;
                sm_controllers[index].target = CAN_CS_UNINIT;
                sm_controllers[index].armed  = FALSE;
            }
            SchM_Exit_CanSM_CANSM_STATE();
        }
    }
}

CANSM_SEC_CODE void
CanSM_MainFunction(void)
{
    SchM_Enter_CanSM_CANSM_STATE();
    const CanSM_ConfigType *config = sm_config;
    SchM_Exit_CanSM_CANSM_STATE();
    if (config != NULL_PTR)
    {
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i)
        {
            CanSM_RunNetwork(config, i);
        }
    }
}

CANSM_SEC_CODE Std_ReturnType
CanSM_GetBusOffCount(NetworkHandleType network, uint8 *count)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, NULL_PTR, &error);
    if (slot < CANSM_NETWORK_CAPACITY)
    {
        if (count != NULL_PTR)
        {
            *count = sm_states[slot].bus_off_count;
        }
        else
        {
            error = CANSM_E_PARAM_POINTER;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_GET_BOR_COUNT, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}
CANSM_SEC_CODE void
CanSM_DeInit(void)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    if (sm_config == NULL_PTR)
    {
        error = CANSM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i)
        {
            if (sm_states[i].phase != CANSM_NO)
            {
                error = CANSM_E_NOT_IN_NO_COM;
            }
        }
        if (error == 0u)
        {
            sm_config = NULL_PTR;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_DEINIT, error);
}

CANSM_SEC_CODE void
CanSM_TxTimeoutException(NetworkHandleType Channel)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(Channel, NULL_PTR, &error);
    if ((slot < CANSM_NETWORK_CAPACITY) && (sm_states[slot].phase == CANSM_FULL))
    {
        sm_states[slot].timeout = TRUE;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_TIMEOUT, error);
}

#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"

#if (CANSM_SET_BAUDRATE_API == STD_ON)
#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
CANSM_SEC_CODE Std_ReturnType
CanSM_SetBaudrate(NetworkHandleType Network, uint16 BaudRateConfigID)
{
    uint8          error  = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(Network, NULL_PTR, &error);
    if ((slot < CANSM_NETWORK_CAPACITY) && (sm_states[slot].phase == CANSM_FULL))
    {
        sm_states[slot].baud   = BaudRateConfigID;
        sm_states[slot].change = TRUE;
        result                 = E_OK;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_BAUD, error);
    return result;
}
#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"
#endif

#if (CANSM_TX_OFFLINE_ACTIVE_SUPPORT == STD_ON)
#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
CANSM_SEC_CODE Std_ReturnType
CanSM_SetEcuPassive(boolean CanSM_Passive)
{
    Std_ReturnType result = E_OK;
    SchM_Enter_CanSM_CANSM_STATE();
    const CanSM_ConfigType *cfg = sm_config;
    if (cfg != NULL_PTR)
    {
        sm_passive = CanSM_Passive;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    if (cfg == NULL_PTR)
    {
        CanSM_Report(CANSM_SID_PASSIVE, CANSM_E_UNINIT);
        result = E_NOT_OK;
    }
    else
    {
        const CanIf_PduModeType source = CanSM_Passive ? CANIF_ONLINE : CANIF_TX_OFFLINE_ACTIVE;
        const CanIf_PduModeType target = CanSM_Passive ? CANIF_TX_OFFLINE_ACTIVE : CANIF_ONLINE;
        for (uint16 i = 0u; i < CANSM_CONTROLLER_CAPACITY; ++i)
        {
            CanIf_PduModeType mode;
            if (CanIf_GetPduMode(cfg->controllers[i], &mode) != E_OK)
            {
                result = E_NOT_OK;
            }
            else if (mode == source)
            {
                if (CanIf_SetPduMode(cfg->controllers[i], target) != E_OK)
                {
                    result = E_NOT_OK;
                }
            }
            else
            { /* Offline paths remain offline. */
            }
        }
    }
    return result;
}
#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"
#endif

#if (CANSM_PNC_SUPPORT == STD_ON)
#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
CANSM_SEC_CODE void
CanSM_ConfirmCtrlPnAvailability(uint8 ControllerId)
{
    uint8             error   = 0u;
    NetworkHandleType network = 0u;
    uint16            index   = CANSM_CONTROLLER_CAPACITY;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(ControllerId, &index, &error);
    if (slot < CANSM_NETWORK_CAPACITY)
    {
        network = sm_config->networks[slot].network;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_CTRL_PN, error);
    if (error == 0u)
    {
        CanNm_ConfirmPnAvailability(network);
    }
}
#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"
#endif
