/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dcm.c
 *  @module    Dcm  (BSW / Diagnostic)
 *  @brief     One UDS protocol with configured physical connections; state in
 *             DCM_STATE, calls and publication outside it.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dcm.h"
#include "Dcm_ComM.h"
#include "PduR_Dcm.h"
#include "ComM_Dcm.h"
#include "Bsw_ProfileConfig.h"
#if defined(DCM_DEM_SUPPORT) && (DCM_DEM_SUPPORT == STD_ON)
#include "Dem_Dcm.h"
#endif
#if defined(DCM_DEV_ERROR_DETECT) && (DCM_DEV_ERROR_DETECT == STD_ON)
#include "Det.h"
#endif
#include "SchM_Dcm.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PDUR_AR_RELEASE_MAJOR_VERSION) || !defined(PDUR_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> PduR_Dcm.h: missing AUTOSAR release"
#elif (PDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (PDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> PduR_Dcm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMM_AR_RELEASE_MAJOR_VERSION) || !defined(COMM_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> ComM_Dcm.h: missing AUTOSAR release"
#elif (COMM_AR_RELEASE_MAJOR_VERSION != 4U) || (COMM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> ComM_Dcm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> SchM_Dcm.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> SchM_Dcm.h: incompatible AUTOSAR release"
#endif
#if defined(DCM_DEM_SUPPORT) && (DCM_DEM_SUPPORT == STD_ON)
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> Dem_Dcm.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> Dem_Dcm.h: incompatible AUTOSAR release"
#endif
#endif
#if defined(DCM_DEV_ERROR_DETECT) && (DCM_DEV_ERROR_DETECT == STD_ON)
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> Det.h: incompatible AUTOSAR release"
#endif
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#ifndef DCM_DEM_SUPPORT
#define DCM_DEM_SUPPORT STD_OFF
#endif
#ifndef DCM_SNAPSHOT_SUPPORT
#define DCM_SNAPSHOT_SUPPORT STD_OFF
#endif
#ifndef DCM_DEV_ERROR_DETECT
#define DCM_DEV_ERROR_DETECT STD_OFF
#endif
#if (DCM_DEV_ERROR_DETECT == STD_ON)
#define DCM_INSTANCE_ID                0u
#define DCM_API_STORE                  0x61u
#define DCM_E_SET_PROG_CONDITIONS_FAIL 0x09u
#define DCM_API_INIT                   0x01u
#define DCM_E_INIT_FAILED              0x08u
#endif
#ifndef DCM_BUFFER_CAPACITY
#define DCM_BUFFER_CAPACITY 256u
#endif
#ifndef DCM_SECURITY_CAPACITY
#define DCM_SECURITY_CAPACITY 1u
#endif
#ifndef DCM_ROUTINE_CAPACITY
#define DCM_ROUTINE_CAPACITY 1u
#endif
/* Control publication 0 is idle, 1..12 carry a communication mode plus one. */
#define DCM_RESTORE_COMMUNICATION (RTE_MODE_DcmCommunicationControl_DCM_ENABLE_RX_TX_NORM_NM + 1u)
#define DCM_STORE_THEN_RESET      0x10u
#define DCM_EXECUTE_RESET         0x11u
#define DCM_CLEAR_RETAINED        0x12u
#define DCM_CANCEL_RESET          0x13u
#define DCM_SID_CLEAR             0x14u
#define DCM_SID_READ_DTC          0x19u
#define DCM_SID_SECURITY          0x27u
#define DCM_SID_WRITE             0x2eu
#define DCM_SID_ROUTINE           0x31u
#define DCM_SID_DTC_SETTING       0x85u
#define DCM_COMPARE_KEY_FAILED    11u
#define DCM_RESPONSE_PENDING      0x78u
#define DCM_NO_SECURITY_ROW       0xffffu
#define DCM_SESSION_DID           0xf186u
#define DCM_OBD_DATA              0xf400u
#define DCM_OBD_INFO              0xf800u
#define DCM_OBD_BLOCK             32u
#define DCM_DID_FAMILY            0xff00u
#define DCM_SID_SESSION           0x10u
#define DCM_SID_READ              0x22u
#define DCM_SID_TESTER            0x3eu
#define DCM_NEGATIVE              0x7fu
#define DCM_POSITIVE_READ         0x62u
#define DCM_POSITIVE_DSC          0x50u
#define DCM_POSITIVE_TP           0x7eu
#define DCM_DID_DATA_LENGTH       4u
#define DCM_SPRMIB                0x80u
#define DCM_SID_ECU_RESET         0x11u
#define DCM_SID_COMM_CONTROL      0x28u
#define DCM_COMM_TYPE_MASK        0x0fu
#define DCM_POS_RESP_OFFSET       0x40u
#define DCM_RESPONSE_LOW_MIN      0x40u
#define DCM_RESPONSE_LOW_MAX      0x7fu
#define DCM_RESPONSE_HIGH_MIN     0xc0u
#define DCM_SUBFUNCTION           0x7fu
#define DCM_NO_COM                0u
#define DCM_SILENT_COM            1u
#define DCM_FULL_COM              2u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    DCM_IDLE,
    DCM_RESETTING,
    DCM_RECEIVING,
    DCM_REQUEST,
    DCM_PROCESSING,
    DCM_RESPONSE,
    DCM_TRANSMITTING,
    DCM_PENDING_CLEAR
} Dcm_StateType;
typedef enum
{
    DCM_PUBLISH_NONE,
    DCM_PUBLISH_INACTIVE,
    DCM_PUBLISH_ACTIVE,
    DCM_PUBLISH_AUTHENTICATION,
    DCM_PUBLISH_SESSION,
    DCM_PUBLISH_DTC_ENABLE,
    DCM_PUBLISH_CONTROL,
    DCM_PUBLISH_SKIP
} Dcm_PublicationKindType;
typedef struct
{
    Dcm_PublicationKindType                  kind;
    NetworkHandleType                        channel;
    Rte_ModeType_DcmDiagnosticSessionControl mode;
    Ecu_DcmAuthenticationModeType            authentication;
    uint8                                    dem_client;
    const Dcm_ControlConfigType             *binding;
    uint8                                    control; /**< 0x28 mode plus one, or a restart publication. */
    Dcm_ProgConditionsType                   prog;
} Dcm_PublicationType;
typedef enum
{
    DCM_ROUTINE_IDLE,
    DCM_ROUTINE_RUNNING,
    DCM_ROUTINE_STOPPED
} Dcm_RoutineStateType;
typedef struct
{
    uint32 delay;    /**< MainFunction ticks before this level accepts a fresh request. */
    uint8  attempts; /**< Consecutive invalid keys for this level. */
} Dcm_AttemptType;
/* External calls use executor-owned buffers. Neither Init nor TP callbacks use
 * these buffers, and a reentrant MainFunction cannot acquire the executor. */
typedef struct
{
    const Dcm_ConfigType  *configuration;
    uint32                 generation;
    uint8                  request[DCM_BUFFER_CAPACITY];
    uint8                  response[DCM_BUFFER_CAPACITY];
    Dcm_MsgContextType     message;
    Dcm_SesCtrlType        session;
    Dcm_SesCtrlType        pending_session;
    uint8                  control; /**< Deferred until DSD confirms successful delivery. */
    Dcm_ProgConditionsType prog;
    boolean                cancelled;        /**< Legacy read encountered an invalidated execution. */
    uint32                 session_revision; /**< Reject state updates overtaken by a session reset. */
    Dcm_SecLevelType       level;
    uint16                 seed_row;        /**< Index of a successful fresh seed, or DCM_NO_SECURITY_ROW. */
    boolean                polling_clear;   /**< Selection and first Dem_ClearDTC already happened. */
    boolean                pending_clear;   /**< Dem has yet to consume its durable result. */
    boolean                setting_changed; /**< A Dem setting call completed successfully. */
    boolean                setting_off;     /**< The new setting, valid when setting_changed is true. */
} Dcm_WorkType;
/* The TP lifetime of the one admitted response. Only the Main executor admits, and
 * only from DCM_LOWER_IDLE, so DCM_TRANSMITTING implies CALLING or AWAITING: Init
 * moves the request out of DCM_TRANSMITTING and no new request can return to it
 * before this lifetime ends. Init cannot recycle a call still on the stack; it
 * retires only AWAITING and requires that old TP lifetime to be quiesced. */
typedef enum
{
    DCM_LOWER_IDLE,    /**< No reserved TP identity. */
    DCM_LOWER_CALLING, /**< PduR_DcmTransmit is on the stack. */
    DCM_LOWER_SETTLED, /**< Confirmed before PduR_DcmTransmit returned. */
    DCM_LOWER_AWAITING /**< Accepted; TpTxConfirmation is still due. */
} Dcm_LowerType;
/* These actors and their publication cursors outlive Init. Resetting them could
 * overlap synchronous application calls or let an old publisher overtake a new one. */
typedef struct
{
    boolean           executing;                /**< Main executor is in flight. */
    uint32            published_diagnostic;     /**< Last demand revision. */
    uint32            published_session;        /**< Last session revision. */
    uint32            published_initialization; /**< Last authentication revision. */
    NetworkHandleType published_channel;        /**< Last demand channel. */
    boolean           published_active;         /**< Last demand state. */
} Dcm_ActorsType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define DCM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dcm_MemMap.h"
/* All fields below are protected by DCM_STATE. Init resets the connection, but
 * preserves in-flight executors and publishers: reentrant callbacks must not start
 * a second non-reentrant ReadData or publish an older mode after a newer one. */
static Dcm_WorkType     dcm_work DCM_SEC_VAR_CLEARED;     /**< Only the MainFunction executor accesses it. */
static Dcm_SecLevelType dcm_security DCM_SEC_VAR_CLEARED; /**< Active level of the connection owner. */
static uint16           dcm_seed_row DCM_SEC_VAR_CLEARED; /**< Single seed sequence; reset and Init invalidate it. */
/** Per-level invalid keys and delay, retained across sessions. */
static Dcm_AttemptType dcm_attempts[DCM_SECURITY_CAPACITY] DCM_SEC_VAR_CLEARED;
/** Per-routine sequence state, reset with its session. */
static Dcm_RoutineStateType         dcm_routines[DCM_ROUTINE_CAPACITY] DCM_SEC_VAR_CLEARED;
static const Dcm_ControlConfigType *control_binding
    DCM_SEC_VAR_CLEARED; /**< Owner of the pending or restricted network, retained for Init restoration.
                          */
static uint8                  pending_control DCM_SEC_VAR_CLEARED; /**< Pending DSD confirmation. */
static uint8                  publish_control DCM_SEC_VAR_CLEARED; /**< Confirmed action awaiting publication. */
static Dcm_ProgConditionsType retained DCM_SEC_VAR_CLEARED;        /**< Copied for the serialized publisher. */
static uint8                  disabled_groups DCM_SEC_VAR_CLEARED; /**< Normal and NM groups needing restoration. */
static boolean dcm_dtc_off DCM_SEC_VAR_CLEARED;       /**< Default session publication restores Dem reporting. */
static boolean dcm_clear_pending DCM_SEC_VAR_CLEARED; /**< Drain Dem's completion even after TP failure. */
static boolean dcm_clear_silent DCM_SEC_VAR_CLEARED;  /**< TP failure prevents further responses. */
static uint32  dcm_clear_wait DCM_SEC_VAR_CLEARED;    /**< Ticks until the next NRC 0x78 is due. */
static const Dcm_ConfigType *dcm_configuration DCM_SEC_VAR_CLEARED;         /**< Selected immutable configuration. */
static Dcm_StateType         dcm_s DCM_SEC_VAR_CLEARED;                     /**< Current request phase; Init resets. */
static uint8         dcm_request[DCM_BUFFER_CAPACITY] DCM_SEC_VAR_CLEARED;  /**< Rx bytes; Init retires their length. */
static uint8         dcm_response[DCM_BUFFER_CAPACITY] DCM_SEC_VAR_CLEARED; /**< Tx bytes; owned until confirmation. */
static PduLengthType request_length DCM_SEC_VAR_CLEARED;                    /**< Reserved Rx size; Init resets. */
static PduLengthType dcm_received DCM_SEC_VAR_CLEARED;                      /**< Copied Rx bytes; Init resets. */
static PduLengthType response_length DCM_SEC_VAR_CLEARED;                   /**< Completed Tx size; Init resets. */
static PduLengthType dcm_copied DCM_SEC_VAR_CLEARED;                        /**< Tx copy cursor; Init resets. */
static PduLengthType confirmed DCM_SEC_VAR_CLEARED;                         /**< Tx retry boundary; Init resets. */
static boolean       active_enabled DCM_SEC_VAR_CLEARED; /**< ActiveDiagnostic switch; Init enables. */
static boolean       dcm_diagnostic DCM_SEC_VAR_CLEARED; /**< Diagnostic demand; Init clears. */
static uint8         communication[CANTP_CONNECTION_CAPACITY] DCM_SEC_VAR_CLEARED; /**< Connection mode. */
static uint32        active_connection DCM_SEC_VAR_CLEARED;          /**< Admitted request and session owner. */
static PduIdType     active_receive DCM_SEC_VAR_CLEARED;             /**< Actual PDU ID of the reserved request. */
static Dcm_SesCtrlType dcm_ses DCM_SEC_VAR_CLEARED;                  /**< Active session; Init selects default. */
static Dcm_SesCtrlType dcm_pending_session DCM_SEC_VAR_CLEARED;      /**< Session awaiting successful completion. */
static boolean         session_change_cancelled DCM_SEC_VAR_CLEARED; /**< Reset veto for this request; Init clears. */
static uint32          s3_remaining DCM_SEC_VAR_CLEARED;             /**< Idle session ticks; Init resets. */
static uint16          p2_remaining DCM_SEC_VAR_CLEARED;             /**< FullCom wait ticks; Init resets. */
static uint32          dcm_generation DCM_SEC_VAR_CLEARED;           /**< Request identity; Init and Rx advance. */
static Dcm_LowerType   dcm_lower DCM_SEC_VAR_CLEARED;                /**< Reserved TP lifetime; see above. */
static PduIdType       dcm_lower_transmit DCM_SEC_VAR_CLEARED;       /**< Reserved confirmation ID; Init preserves. */
/* Publication revisions are monotonic. One publisher drains the latest state;
 * a callback may change it, but may not recursively flush it out of order. */
static boolean        dcm_publishing DCM_SEC_VAR_CLEARED;      /**< Publication owner; Init preserves. */
static uint32         initialization DCM_SEC_VAR_CLEARED;      /**< Authentication revision; Init advances. */
static uint32         session_revision DCM_SEC_VAR_CLEARED;    /**< Session publication; Init advances. */
static uint32         pending_active DCM_SEC_VAR_CLEARED;      /**< Per-request effects; publisher drains each. */
static uint32         diagnostic_revision DCM_SEC_VAR_CLEARED; /**< Every request/transition; Init advances. */
static Dcm_ActorsType dcm_actors DCM_SEC_VAR_CLEARED;          /**< DCM_STATE; preserved by Init. */
#define DCM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dcm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dcm.c -> Dcm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.c -> Dcm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (DCM_DEV_ERROR_DETECT == STD_ON)
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_ReportStoreError(void)
{
    (void)Det_ReportError(DCM_MODULE_ID, DCM_INSTANCE_ID, DCM_API_STORE, DCM_E_SET_PROG_CONDITIONS_FAIL);
}
static DCM_SEC_CODE void
Dcm_ReportInitError(void)
{
    (void)Det_ReportError(DCM_MODULE_ID, DCM_INSTANCE_ID, DCM_API_INIT, DCM_E_INIT_FAILED);
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#else
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_ReportStoreError(void)
{
}
static DCM_SEC_CODE void
Dcm_ReportInitError(void)
{
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#endif
#if (DCM_DEM_SUPPORT == STD_ON)
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_RestoreDtcSetting(uint8 client)
{
    (void)Dem_EnableDTCSetting(client);
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#else
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_RestoreDtcSetting(uint8 client)
{
    (void)client;
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#endif
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_Lock(void)
{
    dcm_security = DCM_SEC_LEV_LOCKED;
    dcm_seed_row = DCM_NO_SECURITY_ROW;
    for (uint16 i = 0u; i < DCM_ROUTINE_CAPACITY; ++i)
    {
        dcm_routines[i] = DCM_ROUTINE_IDLE;
    }
}

static DCM_SEC_CODE void
Dcm_SetSession(Dcm_SesCtrlType next)
{
    Dcm_Lock();
    if (disabled_groups != 0u)
    {
        const Dcm_UdsConfigType *uds       = dcm_configuration->uds;
        boolean                  supported = FALSE;
        if ((next != DCM_DEFAULT_SESSION) && (uds != NULL_PTR))
        {
            for (uint16 i = 0u; i < uds->service_count; ++i)
            {
                const Dcm_ServiceConfigType *service = &uds->services[i];
                if ((service->sid == DCM_SID_COMM_CONTROL) &&
                    ((service->access.sessions == 0u) || ((service->access.sessions & (1u << next)) != 0u)))
                {
                    supported = TRUE;
                }
            }
        }
        if (!supported)
        {
            publish_control = DCM_RESTORE_COMMUNICATION;
            disabled_groups = 0u;
        }
    }
    dcm_ses = next;
    ++session_revision;
}

static DCM_SEC_CODE void
Dcm_Release(void)
{
    pending_control = 0u;
    /* SWS_Dcm_00834: close admission from confirmation until the new initialization. */
    dcm_s      = ((publish_control == DCM_STORE_THEN_RESET) || (publish_control == DCM_EXECUTE_RESET)) ? DCM_RESETTING
                                                                                                       : DCM_IDLE;
    dcm_copied = 0u;
    confirmed  = 0u;
    dcm_pending_session      = 0u;
    session_change_cancelled = FALSE;
    s3_remaining             = (dcm_ses == DCM_DEFAULT_SESSION) ? 0u : dcm_configuration->s3_ticks;
    if ((dcm_diagnostic == TRUE) && (dcm_ses == DCM_DEFAULT_SESSION))
    {
        dcm_diagnostic = FALSE;
        ++diagnostic_revision;
    }
}

static DCM_SEC_CODE const Dcm_ConnectionConfigType *
Dcm_ActiveConnection(void)
{
    return &dcm_configuration->connections[active_connection];
}

/* Called only while holding DCM_STATE; claims each effect before its external call. */
static DCM_SEC_CODE Dcm_PublicationType
Dcm_NextPublication(void)
{
    Dcm_PublicationType effect = {.kind = DCM_PUBLISH_NONE};
    if (publish_control != 0u)
    {
        effect.kind     = DCM_PUBLISH_CONTROL;
        effect.binding  = control_binding;
        effect.control  = publish_control;
        effect.channel  = Dcm_ActiveConnection()->channel;
        effect.prog     = retained;
        publish_control = 0u;
    }
    else if (pending_active > 0u)
    {
        --pending_active;
        effect.kind                  = DCM_PUBLISH_ACTIVE;
        effect.channel               = Dcm_ActiveConnection()->channel;
        dcm_actors.published_active  = TRUE;
        dcm_actors.published_channel = effect.channel;
    }
    else if (
        (dcm_actors.published_active == TRUE) &&
        ((dcm_diagnostic == FALSE) || (dcm_actors.published_channel != Dcm_ActiveConnection()->channel)))
    {
        effect.kind                 = DCM_PUBLISH_INACTIVE;
        effect.channel              = dcm_actors.published_channel;
        dcm_actors.published_active = FALSE;
    }
    else if (dcm_actors.published_initialization != initialization)
    {
        effect.kind           = DCM_PUBLISH_AUTHENTICATION;
        effect.authentication = dcm_configuration->authentication_mode;
        if (dcm_configuration->uds != NULL_PTR)
        {
            effect.binding = dcm_configuration->uds->control;
        }
        dcm_actors.published_initialization = initialization;
    }
    else if ((dcm_ses == DCM_DEFAULT_SESSION) && (dcm_dtc_off == TRUE))
    {
        dcm_dtc_off       = FALSE;
        effect.kind       = DCM_PUBLISH_DTC_ENABLE;
        effect.dem_client = dcm_configuration->uds->dem_client;
    }
    else if (dcm_actors.published_session != session_revision)
    {
        effect.kind                  = DCM_PUBLISH_SESSION;
        effect.mode                  = (dcm_ses == DCM_DEFAULT_SESSION)
            ? RTE_MODE_DcmDiagnosticSessionControl_DCM_DEFAULT_SESSION
            : RTE_MODE_DcmDiagnosticSessionControl_DCM_EXTENDED_DIAGNOSTIC_SESSION;
        dcm_actors.published_session = session_revision;
    }
    else if (dcm_actors.published_diagnostic != diagnostic_revision)
    {
        dcm_actors.published_diagnostic = diagnostic_revision;
        dcm_actors.published_active     = dcm_diagnostic;
        dcm_actors.published_channel    = Dcm_ActiveConnection()->channel;
        effect.channel                  = dcm_actors.published_channel;
        effect.kind                     = DCM_PUBLISH_SKIP;
    }
    else
    {
        dcm_publishing = FALSE;
    }
    return effect;
}

static DCM_SEC_CODE Std_ReturnType
Dcm_Store(const Dcm_ControlConfigType *binding, const Dcm_ProgConditionsType *conditions)
{
    const Std_ReturnType status = binding->store(DCM_INITIAL, conditions);
    if (status != E_OK)
    {
        Dcm_ReportStoreError();
    }
    return status;
}

static DCM_SEC_CODE void
Dcm_ConfirmControl(void)
{
    publish_control = pending_control;
    if ((pending_control > 0u) && (pending_control <= 12u))
    {
        const uint8 mode   = pending_control - 1u;
        const uint8 groups = (mode / 4u) + 1u;
        if ((mode % 4u) == 0u)
        {
            disabled_groups &= (uint8)(~groups);
        }
        else
        {
            disabled_groups |= groups;
        }
    }
    pending_control = 0u;
}

static DCM_SEC_CODE void
Dcm_PublishControl(const Dcm_PublicationType *effect)
{
    if (effect->control <= 12u)
    {
        const uint8 mode = effect->control - 1u;
        (void)effect->binding->switch_mode(mode);
        effect->binding->notify(effect->channel, mode);
    }
    if (effect->control == DCM_STORE_THEN_RESET)
    {
        const Std_ReturnType result = Dcm_Store(effect->binding, &effect->prog);
        if (result == E_OK)
        {
            (void)effect->binding->reset(RTE_MODE_DcmEcuReset_DCM_EXECUTE);
        }
        else
        {
            (void)effect->binding->reset(RTE_MODE_DcmEcuReset_DCM_NONE);
            SchM_Enter_Dcm_DCM_STATE();
            if (dcm_s == DCM_RESETTING)
            {
                dcm_s = DCM_IDLE;
            }
            SchM_Exit_Dcm_DCM_STATE();
        }
    }
    else if (effect->control == DCM_EXECUTE_RESET)
    {
        (void)effect->binding->reset(RTE_MODE_DcmEcuReset_DCM_EXECUTE);
    }
    else if (effect->control == DCM_CLEAR_RETAINED)
    {
        const Dcm_ProgConditionsType clear  = {0};
        const Std_ReturnType         status = Dcm_Store(effect->binding, &clear);
        if (status != E_OK)
        {
            /* Storage still owns the record. No reset may be scheduled on this path. */
            (void)effect->binding->reset(RTE_MODE_DcmEcuReset_DCM_NONE);
        }
    }
    else if (effect->control == DCM_CANCEL_RESET)
    {
        (void)effect->binding->reset(RTE_MODE_DcmEcuReset_DCM_NONE);
    }
    else
    {
        /* Communication control only. */
    }
}

static DCM_SEC_CODE void
Dcm_Publish(void)
{
    boolean owner = FALSE;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (dcm_publishing == FALSE))
    {
        dcm_publishing = TRUE;
        owner          = TRUE;
    }
    SchM_Exit_Dcm_DCM_STATE();
    while (owner == TRUE)
    {
        Dcm_PublicationType effect;
        SchM_Enter_Dcm_DCM_STATE();
        effect = Dcm_NextPublication();
        SchM_Exit_Dcm_DCM_STATE();
        switch (effect.kind)
        {
            case DCM_PUBLISH_CONTROL:
                Dcm_PublishControl(&effect);
                break;
            case DCM_PUBLISH_INACTIVE:
                ComM_DCM_InactiveDiagnostic(effect.channel);
                break;
            case DCM_PUBLISH_ACTIVE:
                ComM_DCM_ActiveDiagnostic(effect.channel);
                break;
            case DCM_PUBLISH_AUTHENTICATION:
                if (effect.binding != NULL_PTR)
                {
                    if (effect.binding->switch_mode != NULL_PTR)
                    {
                        (void)effect.binding->switch_mode(RTE_MODE_DcmCommunicationControl_DCM_ENABLE_RX_TX_NORM_NM);
                    }
                    if (effect.binding->reset != NULL_PTR)
                    {
                        (void)effect.binding->reset(RTE_MODE_DcmEcuReset_DCM_NONE);
                    }
                }
                effect.authentication(0u);
                break;
            case DCM_PUBLISH_SESSION:
                /* The generated immediate switch serializes its own state in every context. */
                (void)SchM_Switch_Dcm_DcmDiagnosticSessionControl(effect.mode);
                break;
            case DCM_PUBLISH_DTC_ENABLE:
                Dcm_RestoreDtcSetting(effect.dem_client);
                break;
            case DCM_PUBLISH_SKIP:
                break;
            default:
                owner = FALSE;
                break;
        }
    }
}

/* ISO availability identifiers occupy every 0x20th position in these OBD DID families. */
static DCM_SEC_CODE boolean
Dcm_IsAvailability(uint16 did)
{
    return (((did & DCM_DID_FAMILY) == DCM_OBD_DATA) || ((did & DCM_DID_FAMILY) == DCM_OBD_INFO)) &&
        ((did % DCM_OBD_BLOCK) == 0u);
}

static DCM_SEC_CODE boolean
Dcm_ValidServiceTables(const Dcm_UdsConfigType *uds)
{
    return (uds == NULL_PTR) ||
        (((uds->service_count == 0u) || (uds->services != NULL_PTR)) &&
         ((uds->read_count == 0u) || (uds->reads != NULL_PTR)) &&
         ((uds->write_count == 0u) || (uds->writes != NULL_PTR)) &&
         ((uds->security_count == 0u) || (uds->security != NULL_PTR)) &&
         ((uds->routine_count == 0u) || (uds->routines != NULL_PTR)) &&
         (uds->security_count <= DCM_SECURITY_CAPACITY) && (uds->routine_count <= DCM_ROUTINE_CAPACITY) &&
         (uds->p2_star_ticks > 0u));
}

static DCM_SEC_CODE boolean
Dcm_MatchesReception(const Dcm_ConnectionConfigType *connection, PduIdType id)
{
    boolean matches = (connection->receive == id);
    if (connection->functional_receives != NULL_PTR)
    {
        for (uint16 i = 0u; (i < connection->functional_receive_count) && (!matches); ++i)
        {
            matches = (connection->functional_receives[i] == id);
        }
    }
    return matches;
}

/* Called inside DCM_STATE. A protocol can admit one request at a time.
 * An extended session and its ComM demand stay with the connection that opened it. */
static DCM_SEC_CODE uint32
Dcm_ReceptionConnection(PduIdType id)
{
    uint32 selected = CANTP_CONNECTION_CAPACITY;
    if ((dcm_configuration != NULL_PTR) && (dcm_s == DCM_IDLE))
    {
        for (uint32 i = 0u; (i < CANTP_CONNECTION_CAPACITY) && (i < dcm_configuration->connection_count) &&
             (selected == CANTP_CONNECTION_CAPACITY);
             ++i)
        {
            const boolean matches = Dcm_MatchesReception(&dcm_configuration->connections[i], id);
            if (matches && (communication[i] != DCM_NO_COM) &&
                ((i == active_connection) ||
                 ((dcm_ses == DCM_DEFAULT_SESSION) && (!dcm_diagnostic) && (pending_active == 0u) &&
                  (!dcm_actors.published_active))))
            {
                selected = i;
            }
        }
    }
    return selected;
}

static DCM_SEC_CODE void
Dcm_Negative(Dcm_WorkType *work, Dcm_NegativeResponseCodeType code)
{
    work->response[0]        = DCM_NEGATIVE;
    work->response[1]        = work->request[0];
    work->response[2]        = code;
    work->message.resDataLen = 2u;
}

static DCM_SEC_CODE boolean
Dcm_Current(uint32 expected)
{
    boolean current;
    SchM_Enter_Dcm_DCM_STATE();
    current = (dcm_generation == expected);
    SchM_Exit_Dcm_DCM_STATE();
    return current;
}

static DCM_SEC_CODE Dcm_ReadDidConfigType
Dcm_ReadEntry(const Dcm_WorkType *work, uint16 did)
{
    const Dcm_UdsConfigType *uds   = work->configuration->uds;
    Dcm_ReadDidConfigType    entry = {did, 0u, NULL_PTR};
    if ((uds != NULL_PTR) && (uds->read_count > 0u))
    {
        for (uint16 i = 0u; (i < uds->read_count) && (entry.read == NULL_PTR); ++i)
        {
            if (uds->reads[i].id == did)
            {
                entry = uds->reads[i];
            }
        }
    }
    else if ((work->configuration->did == did) && (work->configuration->read != NULL_PTR))
    {
        entry.length = DCM_DID_DATA_LENGTH;
        entry.read   = work->configuration->read;
    }
    else
    {
        /* Unsupported DIDs do not contribute to a multi-DID response. */
    }
    return entry;
}

/* Availability DIDs advertise the identifiers in their block. The last bit
 * also advertises the next block when a later DID in the family exists. */
static DCM_SEC_CODE uint32
Dcm_AvailabilityBit(uint16 block, uint16 did)
{
    uint32 result = 0u;
    if (((did & DCM_DID_FAMILY) == (block & DCM_DID_FAMILY)) && (did > block))
    {
        const uint32 distance = (uint32)did - block;
        const uint32 bit      = (distance > DCM_OBD_BLOCK) ? (DCM_OBD_BLOCK - 1u) : (distance - 1u);
        result                = (uint32)0x80000000u >> bit;
    }
    return result;
}

static DCM_SEC_CODE uint32
Dcm_Availability(const Dcm_WorkType *work, uint16 did)
{
    uint32 mask = 0u;
    if (Dcm_IsAvailability(did) == TRUE)
    {
        const Dcm_UdsConfigType *uds = work->configuration->uds;
        if ((uds != NULL_PTR) && (uds->read_count > 0u))
        {
            for (uint16 i = 0u; i < uds->read_count; ++i)
            {
                mask |= Dcm_AvailabilityBit(did, uds->reads[i].id);
            }
        }
        else if (work->configuration->read != NULL_PTR)
        {
            mask = Dcm_AvailabilityBit(did, work->configuration->did);
        }
        else
        {
            /* The profile has only the internal session DID. */
        }
    }
    return mask;
}

static DCM_SEC_CODE void
Dcm_ReadValue(Dcm_WorkType *work, uint16 did)
{
    const Dcm_MsgLenType offset = work->message.resDataLen;
    if (Dcm_Current(work->generation) == FALSE)
    {
        work->cancelled = TRUE;
    }
    else
    {
        uint8 *const data                  = &work->message.resData[offset + 2u];
        const uint32 availability          = Dcm_Availability(work, did);
        work->message.resData[offset]      = (uint8)(did / 256u);
        work->message.resData[offset + 1u] = (uint8)(did % 256u);
        if (did == DCM_SESSION_DID)
        {
            data[0]                   = work->session;
            work->message.resDataLen += 3u;
        }
        else if (availability != 0u)
        {
            data[0]                   = (uint8)(availability >> 24u);
            data[1]                   = (uint8)(availability >> 16u);
            data[2]                   = (uint8)(availability >> 8u);
            data[3]                   = (uint8)availability;
            work->message.resDataLen += 6u;
        }
        else
        {
            const Dcm_ReadDidConfigType entry = Dcm_ReadEntry(work, did);
            if ((entry.read != NULL_PTR) && (entry.read(data) == E_OK))
            {
                work->message.resDataLen += (Dcm_MsgLenType)entry.length + 2u;
            }
            else
            {
                /* Discard partial output on an application/RTE infrastructure failure. */
                Dcm_Negative(work, DCM_E_GENERALREJECT);
            }
        }
    }
}

static DCM_SEC_CODE Dcm_MsgLenType
Dcm_ReadSize(const Dcm_WorkType *work, uint16 did)
{
    Dcm_MsgLenType size = 0u;
    if (did == DCM_SESSION_DID)
    {
        size = 3u;
    }
    else if (Dcm_Availability(work, did) != 0u)
    {
        size = 6u;
    }
    else
    {
        const Dcm_ReadDidConfigType entry = Dcm_ReadEntry(work, did);
        if (entry.read != NULL_PTR)
        {
            size = (Dcm_MsgLenType)entry.length + 2u;
        }
    }
    return size;
}

static DCM_SEC_CODE void
Dcm_ReadData(Dcm_WorkType *work)
{
    if ((work->message.reqDataLen < 2u) || ((work->message.reqDataLen % 2u) != 0u) ||
        ((work->configuration->max_did_to_read != 0u) &&
         ((work->message.reqDataLen / 2u) > work->configuration->max_did_to_read)))
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else
    {
        Dcm_MsgLenType i;
        Dcm_MsgLenType length = 0u;
        /* ISO 14229-1 Figure 15: validate the complete response before reading data. */
        for (i = 0u; i < work->message.reqDataLen; i += 2u)
        {
            const uint16 did  = ((uint16)work->message.reqData[i] * 256u) + work->message.reqData[i + 1u];
            length           += Dcm_ReadSize(work, did);
        }
        if (length == 0u)
        {
            Dcm_Negative(work, DCM_E_REQUESTOUTOFRANGE);
        }
        else if (length > work->message.resMaxDataLen)
        {
            Dcm_Negative(work, DCM_E_RESPONSETOOLONG);
        }
        else
        {
            work->response[0]        = DCM_POSITIVE_READ;
            work->message.resDataLen = 0u;
            i                        = 0u;
            while ((i < work->message.reqDataLen) && (work->response[0] == DCM_POSITIVE_READ) &&
                   (work->cancelled == FALSE))
            {
                const uint16 did = ((uint16)work->message.reqData[i] * 256u) + work->message.reqData[i + 1u];
                if (Dcm_ReadSize(work, did) != 0u)
                {
                    Dcm_ReadValue(work, did);
                }
                i += 2u;
            }
        }
    }
}

static DCM_SEC_CODE void
Dcm_SessionRequest(Dcm_WorkType *work)
{
    if (work->message.reqDataLen == 0u)
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else if (
        (work->message.reqData[0] != DCM_DEFAULT_SESSION) &&
        (work->message.reqData[0] != DCM_EXTENDED_DIAGNOSTIC_SESSION))
    {
        Dcm_Negative(work, DCM_E_SUBFUNCTIONNOTSUPPORTED);
    }
    else if (work->message.reqDataLen != 1u)
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else
    {
        work->pending_session    = work->message.reqData[0];
        work->response[0]        = DCM_POSITIVE_DSC;
        work->message.resData[0] = work->message.reqData[0];
        work->message.resData[1] = (uint8)(work->configuration->p2_ms / 256u);
        work->message.resData[2] = (uint8)(work->configuration->p2_ms % 256u);
        work->message.resData[3] = (uint8)((work->configuration->p2_star_ms / 10u) / 256u);
        work->message.resData[4] = (uint8)((work->configuration->p2_star_ms / 10u) % 256u);
        work->message.resDataLen = 5u;
    }
}

static DCM_SEC_CODE uint16
Dcm_U16(const uint8 *bytes)
{
    return ((uint16)bytes[0] * 256u) + bytes[1];
}

static DCM_SEC_CODE void
Dcm_Positive(Dcm_WorkType *work, Dcm_MsgLenType length)
{
    work->response[0]        = work->request[0] + DCM_POS_RESP_OFFSET;
    work->message.resDataLen = length;
}

static DCM_SEC_CODE Dcm_NegativeResponseCodeType
Dcm_Access(const Dcm_WorkType *work, const Dcm_AccessType *access, Dcm_NegativeResponseCodeType session_error)
{
    Dcm_NegativeResponseCodeType result = 0u;
    if ((access->sessions != 0u) && ((access->sessions & (1u << work->session)) == 0u))
    {
        result = session_error;
    }
    else if ((access->security != 0u) && ((access->security & ((uint64)1u << work->level)) == 0u))
    {
        result = DCM_E_SECURITYACCESSDENIED;
    }
    else
    {
        /* Open in this context. */
    }
    return result;
}

static DCM_SEC_CODE void
Dcm_WriteData(Dcm_WorkType *work)
{
    const Dcm_UdsConfigType     *uds   = work->configuration->uds;
    Dcm_MsgContextType          *msg   = &work->message;
    Dcm_NegativeResponseCodeType error = DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT;
    if (msg->reqDataLen >= 2u)
    {
        const uint16                  did   = Dcm_U16(msg->reqData);
        const Dcm_WriteDidConfigType *entry = NULL_PTR;
        for (uint16 i = 0u; (i < uds->write_count) && (entry == NULL_PTR); ++i)
        {
            if (uds->writes[i].id == did)
            {
                entry = &uds->writes[i];
            }
        }
        error = DCM_E_REQUESTOUTOFRANGE;
        if (entry != NULL_PTR)
        {
            error = Dcm_Access(work, &entry->access, DCM_E_REQUESTOUTOFRANGE);
            if ((error == 0u) && (msg->reqDataLen != ((Dcm_MsgLenType)entry->length + 2u)))
            {
                error = DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT;
            }
            if (error == 0u)
            {
                error = DCM_E_GENERALPROGRAMMINGFAILURE;
                if (entry->write(&msg->reqData[2], &error) == E_OK)
                {
                    msg->resData[0] = msg->reqData[0];
                    msg->resData[1] = msg->reqData[1];
                    Dcm_Positive(work, 2u);
                }
            }
        }
    }
    if (work->response[0] == 0u)
    {
        Dcm_Negative(
            work,
            ((error == 0u) || (error == DCM_RESPONSE_PENDING)) ? DCM_E_GENERALPROGRAMMINGFAILURE : error);
    }
}

/* Only DCM_STATE protects the attempts and seed sequence. Callback results from
 * the same request may update attempts, but a session reset vetoes unlocking. */
static DCM_SEC_CODE Dcm_NegativeResponseCodeType
Dcm_KeyResult(const Dcm_WorkType *work, uint16 row, Std_ReturnType status, Dcm_NegativeResponseCodeType error)
{
    const Dcm_SecurityConfigType *entry = &work->configuration->uds->security[row];
    Dcm_NegativeResponseCodeType  result =
        ((error == 0u) || (error == DCM_RESPONSE_PENDING)) ? DCM_E_CONDITIONSNOTCORRECT : error;
    SchM_Enter_Dcm_DCM_STATE();
    if (dcm_generation == work->generation)
    {
        Dcm_AttemptType *attempt = &dcm_attempts[row];
        if (status == E_OK)
        {
            attempt->attempts = 0u;
            if (session_revision == work->session_revision)
            {
                dcm_security = entry->level;
                result       = 0u;
            }
        }
        else if (status == DCM_COMPARE_KEY_FAILED)
        {
            if (attempt->attempts < entry->max_attempts)
            {
                ++attempt->attempts;
            }
            if (attempt->attempts >= entry->max_attempts)
            {
                attempt->delay = entry->delay_ticks;
                result         = DCM_E_EXCEEDNUMBEROFATTEMPTS;
            }
            else
            {
                result = DCM_E_INVALIDKEY;
            }
        }
        else
        {
            /* Application failures use the configured error response. */
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    return result;
}

static DCM_SEC_CODE Dcm_NegativeResponseCodeType
Dcm_SeedOrKey(Dcm_WorkType *work, uint16 row, boolean seed)
{
    const Dcm_SecurityConfigType *entry   = &work->configuration->uds->security[row];
    Dcm_MsgContextType           *msg     = &work->message;
    Dcm_NegativeResponseCodeType  error   = DCM_E_CONDITIONSNOTCORRECT;
    boolean                       allowed = FALSE;
    boolean                       delayed = FALSE;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_generation == work->generation) && (session_revision == work->session_revision))
    {
        delayed      = (dcm_attempts[row].delay != 0u);
        dcm_seed_row = DCM_NO_SECURITY_ROW;
        allowed      = TRUE;
    }
    SchM_Exit_Dcm_DCM_STATE();
    if (delayed == TRUE)
    {
        error = DCM_E_REQUIREDTIMEDELAYNOTEXPIRED;
    }
    else if (allowed == TRUE)
    {
        if (seed == TRUE)
        {
            if (work->level == entry->level)
            {
                for (uint16 i = 0u; i < entry->seed_length; ++i)
                {
                    msg->resData[(Dcm_MsgLenType)i + 1u] = 0u;
                }
                error = 0u;
            }
            else if (entry->seed(DCM_INITIAL, &msg->resData[1], &error) == E_OK)
            {
                error = DCM_E_CONDITIONSNOTCORRECT;
                SchM_Enter_Dcm_DCM_STATE();
                if ((dcm_generation == work->generation) && (session_revision == work->session_revision))
                {
                    dcm_seed_row = row;
                    error        = 0u;
                }
                SchM_Exit_Dcm_DCM_STATE();
            }
            else
            {
                error = ((error == 0u) || (error == DCM_RESPONSE_PENDING)) ? DCM_E_CONDITIONSNOTCORRECT : error;
            }
        }
        else if (work->seed_row != row)
        {
            error = DCM_E_REQUESTSEQUENCEERROR;
        }
        else
        {
            const Std_ReturnType status = entry->compare(&msg->reqData[1], DCM_INITIAL, &error);
            error                       = Dcm_KeyResult(work, row, status, error);
        }
    }
    else
    {
        /* The request's session or module was reset before execution. */
    }
    return error;
}

static DCM_SEC_CODE void
Dcm_SecurityAccess(Dcm_WorkType *work)
{
    const Dcm_UdsConfigType *uds         = work->configuration->uds;
    Dcm_MsgContextType      *msg         = &work->message;
    const uint8              subfunction = msg->reqData[0];
    const boolean            seed        = ((subfunction & 1u) != 0u);
    const Dcm_SecLevelType   level       = (subfunction + 1u) / 2u;
    uint16                   row         = DCM_NO_SECURITY_ROW;
    for (uint16 i = 0u; (i < uds->security_count) && (row == DCM_NO_SECURITY_ROW); ++i)
    {
        if (uds->security[i].level == level)
        {
            row = i;
        }
    }
    if (row == DCM_NO_SECURITY_ROW)
    {
        Dcm_Negative(work, DCM_E_SUBFUNCTIONNOTSUPPORTED);
    }
    else
    {
        const Dcm_SecurityConfigType *entry     = &uds->security[row];
        const Dcm_MsgLenType          key_bytes = (seed == TRUE) ? 0u : entry->key_length;
        if (msg->reqDataLen != (key_bytes + 1u))
        {
            Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
        }
        else if (((Dcm_MsgLenType)entry->seed_length + 1u) > msg->resMaxDataLen)
        {
            Dcm_Negative(work, DCM_E_RESPONSETOOLONG);
        }
        else
        {
            const Dcm_NegativeResponseCodeType error = Dcm_SeedOrKey(work, row, seed);
            if (error == 0u)
            {
                msg->resData[0] = subfunction;
                Dcm_Positive(work, (seed == TRUE) ? ((Dcm_MsgLenType)entry->seed_length + 1u) : 1u);
            }
            else
            {
                Dcm_Negative(work, error);
            }
        }
    }
}

static DCM_SEC_CODE Dcm_NegativeResponseCodeType
Dcm_InvokeRoutine(Dcm_WorkType *work, uint16 row, uint8 subfunction)
{
    const Dcm_RoutineConfigType *routine = &work->configuration->uds->routines[row];
    const Dcm_RoutineActionType *action  = &routine->actions[subfunction - 1u];
    Dcm_MsgContextType          *msg     = &work->message;
    Dcm_NegativeResponseCodeType error   = Dcm_Access(work, &action->access, DCM_E_REQUESTOUTOFRANGE);
    Dcm_RoutineStateType         state;
    SchM_Enter_Dcm_DCM_STATE();
    state = dcm_routines[row];
    SchM_Exit_Dcm_DCM_STATE();
    if (error != 0u)
    {
        /* Preserve the access check's response. */
    }
    else if (action->invoke == NULL_PTR)
    {
        error = DCM_E_SUBFUNCTIONNOTSUPPORTED;
    }
    else if (msg->reqDataLen != ((Dcm_MsgLenType)action->request_length + 3u))
    {
        error = DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT;
    }
    else if (((Dcm_MsgLenType)action->response_length + 3u) > msg->resMaxDataLen)
    {
        error = DCM_E_RESPONSETOOLONG;
    }
    else if (
        ((subfunction == 2u) && (state != DCM_ROUTINE_RUNNING)) || ((subfunction == 3u) && (state == DCM_ROUTINE_IDLE)))
    {
        error = DCM_E_REQUESTSEQUENCEERROR;
    }
    else
    {
        error = DCM_E_CONDITIONSNOTCORRECT;
        if (action->invoke(&msg->reqData[3], &msg->resData[3], &error) == E_OK)
        {
            error = DCM_E_CONDITIONSNOTCORRECT;
            SchM_Enter_Dcm_DCM_STATE();
            if ((dcm_generation == work->generation) && (session_revision == work->session_revision))
            {
                if (subfunction == 1u)
                {
                    dcm_routines[row] = DCM_ROUTINE_RUNNING;
                }
                else if (subfunction == 2u)
                {
                    dcm_routines[row] = DCM_ROUTINE_STOPPED;
                }
                else
                {
                    /* Reporting results does not change execution state. */
                }
                error = 0u;
            }
            SchM_Exit_Dcm_DCM_STATE();
        }
        else if ((error == 0u) || (error == DCM_RESPONSE_PENDING))
        {
            error = DCM_E_CONDITIONSNOTCORRECT;
        }
        else
        {
            /* Application supplies the reason for rejection. */
        }
    }
    return error;
}

static DCM_SEC_CODE void
Dcm_RoutineControl(Dcm_WorkType *work)
{
    const Dcm_UdsConfigType     *uds = work->configuration->uds;
    Dcm_MsgContextType          *msg = &work->message;
    Dcm_NegativeResponseCodeType error;
    if ((msg->reqData[0] < 1u) || (msg->reqData[0] > 3u))
    {
        error = DCM_E_SUBFUNCTIONNOTSUPPORTED;
    }
    else
    {
        const uint16 id  = Dcm_U16(&msg->reqData[1]);
        uint16       row = uds->routine_count;
        for (uint16 i = 0u; (i < uds->routine_count) && (row == uds->routine_count); ++i)
        {
            if (uds->routines[i].id == id)
            {
                row = i;
            }
        }
        error = DCM_E_REQUESTOUTOFRANGE;
        if (row < uds->routine_count)
        {
            const uint8 subfunction = msg->reqData[0];
            error                   = Dcm_InvokeRoutine(work, row, subfunction);
            if (error == 0u)
            {
                msg->resData[0] = subfunction;
                msg->resData[1] = msg->reqData[1];
                msg->resData[2] = msg->reqData[2];
                Dcm_Positive(work, (Dcm_MsgLenType)uds->routines[row].actions[subfunction - 1u].response_length + 3u);
            }
        }
    }
    if (error != 0u)
    {
        Dcm_Negative(work, error);
    }
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#if (DCM_DEM_SUPPORT == STD_ON)
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_ReadDtcRecords(Dcm_WorkType *work, uint8 client, uint16 count)
{
    Dcm_MsgContextType  *msg    = &work->message;
    const Dcm_MsgLenType length = 2u + ((Dcm_MsgLenType)count * 4u);
    if (length > msg->resMaxDataLen)
    {
        Dcm_Negative(work, DCM_E_RESPONSETOOLONG);
    }
    else
    {
        Std_ReturnType status = E_OK;
        for (Dcm_MsgLenType i = 2u; (i < length) && (status == E_OK); i += 4u)
        {
            uint32 dtc;
            uint8  record_status;
            status = Dem_GetNextFilteredDTC(client, &dtc, &record_status);
            if (status == E_OK)
            {
                msg->resData[i]      = (uint8)(dtc / 65536u);
                msg->resData[i + 1u] = (uint8)((dtc / 256u) % 256u);
                msg->resData[i + 2u] = (uint8)(dtc % 256u);
                msg->resData[i + 3u] = record_status;
            }
        }
        if (status == E_OK)
        {
            Dcm_Positive(work, length);
        }
        else
        {
            Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
        }
    }
}

#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#if (DCM_SNAPSHOT_SUPPORT == STD_ON)
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE Std_ReturnType
Dcm_CopyFrames(Dcm_MsgContextType *msg, uint8 client, uint32 *length)
{
    uint32         size   = 0u;
    Std_ReturnType result = Dem_SelectFreezeFrameData(client, msg->reqData[4]);
    if (result == E_OK)
    {
        result = Dem_GetSizeOfFreezeFrameSelection(client, &size);
    }
    if ((result == E_OK) && (size > (msg->resMaxDataLen - 5u)))
    {
        result = DEM_BUFFER_TOO_SMALL;
    }
    if (result == E_OK)
    {
        result = Dem_GetStatusOfDTC(client, &msg->resData[4]);
    }
    while ((result == E_OK) && (size != 0u))
    {
        uint16 bytes = (uint16)size;
        result       = Dem_GetNextFreezeFrameData(client, &msg->resData[*length], &bytes);
        if ((result == E_OK) && (bytes != 0u))
        {
            *length += bytes;
            size    -= bytes;
        }
        else
        {
            result = E_NOT_OK;
        }
    }
    return result;
}

static DCM_SEC_CODE void
Dcm_ReadSnapshot(Dcm_WorkType *work, uint8 client)
{
    Dcm_MsgContextType *const msg = &work->message;
    if (msg->reqDataLen != 5u)
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else if (msg->resMaxDataLen < 5u)
    {
        Dcm_Negative(work, DCM_E_RESPONSETOOLONG);
    }
    else
    {
        const uint32   dtc    = ((uint32)msg->reqData[1] * 65536u) + Dcm_U16(&msg->reqData[2]);
        uint32         length = 5u;
        Std_ReturnType result = Dem_SelectDTC(client, dtc, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY);
        if (result == E_OK)
        {
            result = Dem_DisableDTCRecordUpdate(client);
        }
        if (result == E_OK)
        {
            result = Dcm_CopyFrames(msg, client, &length);
            if (Dem_EnableDTCRecordUpdate(client) != E_OK)
            {
                result = E_NOT_OK;
            }
        }
        if ((result == DEM_WRONG_DTC) || (result == DEM_NO_SUCH_ELEMENT))
        {
            Dcm_Negative(work, DCM_E_REQUESTOUTOFRANGE);
        }
        else if (result == DEM_BUFFER_TOO_SMALL)
        {
            Dcm_Negative(work, DCM_E_RESPONSETOOLONG);
        }
        else if (result != E_OK)
        {
            Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
        }
        else
        {
            for (uint8 i = 0u; i < 4u; ++i)
            {
                msg->resData[i] = msg->reqData[i];
            }
            Dcm_Positive(work, length);
        }
    }
}

#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#else
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_ReadSnapshot(Dcm_WorkType *work, uint8 client)
{
    (void)client;
    Dcm_Negative(work, DCM_E_SUBFUNCTIONNOTSUPPORTED);
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#endif
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_ReadDtcInformation(Dcm_WorkType *work, uint8 client)
{
    Dcm_MsgContextType   *msg   = &work->message;
    uint16                count = 0u;
    Dem_UdsStatusByteType availability;
    if (msg->reqData[0] == 4u)
    {
        Dcm_ReadSnapshot(work, client);
    }
    else if (msg->reqDataLen != 2u)
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else if (Dem_GetDTCStatusAvailabilityMask(client, &availability, DEM_DTC_ORIGIN_PRIMARY_MEMORY) != E_OK)
    {
        Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
    }
    else
    {
        const uint8 mask = msg->reqData[1] & availability;
        if ((mask != 0u) &&
            ((Dem_SetDTCFilter(client, mask, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY, FALSE, 0u, FALSE) !=
              E_OK) ||
             (Dem_GetNumberOfFilteredDTC(client, &count) != E_OK)))
        {
            Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
        }
        else
        {
            msg->resData[0] = msg->reqData[0];
            msg->resData[1] = availability;
            if (msg->reqData[0] == 1u)
            {
                msg->resData[2] = 1u; /* ISO 14229-1 DTCFormatIdentifier. */
                msg->resData[3] = (uint8)(count / 256u);
                msg->resData[4] = (uint8)(count % 256u);
                Dcm_Positive(work, 5u);
            }
            else
            {
                Dcm_ReadDtcRecords(work, client, count);
            }
        }
    }
}

static DCM_SEC_CODE void
Dcm_ClearDtc(Dcm_WorkType *work, uint8 client)
{
    const Dcm_MsgContextType    *msg   = &work->message;
    Dcm_NegativeResponseCodeType error = 0u;
    if (work->polling_clear == FALSE)
    {
        if (msg->reqDataLen != 3u)
        {
            error = DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT;
        }
        else
        {
            const uint32   dtc       = ((uint32)msg->reqData[0] * 65536u) + Dcm_U16(&msg->reqData[1]);
            Std_ReturnType selection = Dem_SelectDTC(client, dtc, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY);
            if (selection == E_OK)
            {
                selection = Dem_GetDTCSelectionResultForClearDTC(client);
            }
            if (selection != E_OK)
            {
                error = (selection == DEM_WRONG_DTC) ? DCM_E_REQUESTOUTOFRANGE : DCM_E_GENERALPROGRAMMINGFAILURE;
            }
        }
    }
    if (error == 0u)
    {
        const Std_ReturnType status = Dem_ClearDTC(client);
        if (status == E_OK)
        {
            Dcm_Positive(work, 0u);
        }
        else if (status == DEM_PENDING)
        {
            work->pending_clear = TRUE;
            error               = DCM_RESPONSE_PENDING;
        }
        else
        {
            error = DCM_E_GENERALPROGRAMMINGFAILURE;
        }
    }
    if (error != 0u)
    {
        Dcm_Negative(work, error);
    }
}

static DCM_SEC_CODE void
Dcm_DtcSetting(Dcm_WorkType *work, uint8 client)
{
    Dcm_MsgContextType *msg = &work->message;
    if (msg->reqDataLen != 1u)
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else
    {
        const boolean        off    = (msg->reqData[0] == 2u);
        const Std_ReturnType result = (off == TRUE) ? Dem_DisableDTCSetting(client) : Dem_EnableDTCSetting(client);
        if (result == E_OK)
        {
            work->setting_changed = TRUE;
            work->setting_off     = off;
            msg->resData[0]       = msg->reqData[0];
            Dcm_Positive(work, 1u);
        }
        else
        {
            Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
        }
    }
}

static DCM_SEC_CODE void
Dcm_DispatchDem(Dcm_WorkType *work)
{
    const uint8 client = work->configuration->uds->dem_client;
    switch (work->request[0])
    {
        case DCM_SID_READ_DTC:
            Dcm_ReadDtcInformation(work, client);
            break;
        case DCM_SID_CLEAR:
            Dcm_ClearDtc(work, client);
            break;
        case DCM_SID_DTC_SETTING:
            Dcm_DtcSetting(work, client);
            break;
        default:
            Dcm_Negative(work, DCM_E_SERVICENOTSUPPORTED);
            break;
    }
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#else
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE void
Dcm_DispatchDem(Dcm_WorkType *work)
{
    Dcm_Negative(work, DCM_E_SERVICENOTSUPPORTED);
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#endif
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
static DCM_SEC_CODE const Dcm_ServiceConfigType *
Dcm_ExtendedService(const Dcm_WorkType *work)
{
    const Dcm_UdsConfigType     *uds     = work->configuration->uds;
    const Dcm_ServiceConfigType *service = NULL_PTR;
    if (uds != NULL_PTR)
    {
        for (uint16 i = 0u; (i < uds->service_count) && (service == NULL_PTR); ++i)
        {
            if (uds->services[i].sid == work->request[0])
            {
                service = &uds->services[i];
            }
        }
    }
    return service;
}

static DCM_SEC_CODE void
Dcm_RestartRequest(Dcm_WorkType *work, const Dcm_ControlConfigType *binding, uint8 sid, uint8 sub)
{
    const boolean programming = sid == DCM_SID_SESSION;
    const boolean after       = (binding->after & (1u << sub)) != 0u;
    const uint8   prepare     = programming ? binding->boot : sub;
    work->prog                = (Dcm_ProgConditionsType){
        binding->connection,
        binding->tester,
        sid,
        sub,
        programming,
        FALSE,
        after && (work->message.msgAddInfo.suppressPosResponse == 0u)};
    (void)binding->reset(prepare);
    if (after)
    {
        const Std_ReturnType status = Dcm_Store(binding, &work->prog);
        if (status == E_OK)
        {
            work->control = DCM_EXECUTE_RESET;
        }
        else
        {
            (void)binding->reset(RTE_MODE_DcmEcuReset_DCM_NONE);
            Dcm_Negative(work, DCM_E_CONDITIONSNOTCORRECT);
        }
    }
    else
    {
        work->control            = DCM_STORE_THEN_RESET;
        work->message.resData[0] = sub;
        if (programming)
        {
            work->message.resData[1] = (uint8)(work->configuration->p2_ms / 256u);
            work->message.resData[2] = (uint8)(work->configuration->p2_ms % 256u);
            work->message.resData[3] = (uint8)((work->configuration->p2_star_ms / 10u) / 256u);
            work->message.resData[4] = (uint8)((work->configuration->p2_star_ms / 10u) % 256u);
        }
        Dcm_Positive(work, programming ? 5u : 1u);
    }
}

static DCM_SEC_CODE void
Dcm_ControlRequest(Dcm_WorkType *work)
{
    const Dcm_ControlConfigType *binding = work->configuration->uds->control;
    const uint8                  sid     = work->request[0];
    const uint8                  sub     = work->request[1];
    Dcm_NegativeResponseCodeType error   = DCM_E_SUBFUNCTIONNOTSUPPORTED;
    for (uint16 i = 0u; i < binding->count; ++i)
    {
        const Dcm_SubAccessType *rule = &binding->rules[i];
        if ((rule->sid == sid) && (rule->sub == sub))
        {
            error = Dcm_Access(work, &rule->access, DCM_E_SUBFUNCTIONNOTSUPPORTEDINACTIVESESSION);
        }
    }
    if (error != 0u)
    {
        Dcm_Negative(work, error);
    }
    else if (work->message.reqDataLen != ((sid == DCM_SID_COMM_CONTROL) ? 2u : 1u))
    {
        Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
    }
    else if (sid == DCM_SID_COMM_CONTROL)
    {
        const uint8 kind   = work->request[2] & DCM_COMM_TYPE_MASK;
        const uint8 subnet = work->request[2] >> 4u;
        if ((kind == 0u) || (kind > 3u) || ((binding->subnets & (1u << subnet)) == 0u))
        {
            Dcm_Negative(work, DCM_E_REQUESTOUTOFRANGE);
        }
        else
        {
            work->control            = ((kind - 1u) * 4u) + sub + 1u;
            work->message.resData[0] = sub;
            Dcm_Positive(work, 1u);
        }
    }
    else if ((sid == DCM_SID_SESSION) && (sub != DCM_PROGRAMMING_SESSION))
    {
        Dcm_SessionRequest(work);
    }
    else
    {
        Dcm_RestartRequest(work, binding, sid, sub);
    }
}

static DCM_SEC_CODE void
Dcm_DispatchExtended(Dcm_WorkType *work, const Dcm_ServiceConfigType *service)
{
    const uint8                  sid             = service->sid;
    const boolean                has_subfunction = (sid != DCM_SID_WRITE) && (sid != DCM_SID_CLEAR);
    Dcm_NegativeResponseCodeType error = Dcm_Access(work, &service->access, DCM_E_SERVICENOTSUPPORTEDINACTIVESESSION);
    if ((error == 0u) && (has_subfunction == TRUE))
    {
        const Dcm_MsgLenType minimum_length = (sid == DCM_SID_ROUTINE) ? 3u : 1u;
        if (work->message.reqDataLen < minimum_length)
        {
            error = DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT;
        }
        else
        {
            const uint8 sub                              = work->message.reqData[0] & DCM_SUBFUNCTION;
            work->message.msgAddInfo.suppressPosResponse = ((work->message.reqData[0] & DCM_SPRMIB) != 0u) ? 1u : 0u;
            work->message.reqData[0]                     = sub;
            if ((sid != DCM_SID_SECURITY) && ((sub >= 64u) || ((service->subfunctions & ((uint64)1u << sub)) == 0u)))
            {
                error = DCM_E_SUBFUNCTIONNOTSUPPORTED;
            }
        }
    }
    if (error != 0u)
    {
        Dcm_Negative(work, error);
    }
    else
    {
        switch (sid)
        {
            case DCM_SID_SESSION:
            case DCM_SID_ECU_RESET:
            case DCM_SID_COMM_CONTROL:
                if (work->configuration->uds->control != NULL_PTR)
                {
                    Dcm_ControlRequest(work);
                }
                else
                {
                    Dcm_Negative(work, DCM_E_SERVICENOTSUPPORTED);
                }
                break;
            case DCM_SID_WRITE:
                Dcm_WriteData(work);
                break;
            case DCM_SID_SECURITY:
                Dcm_SecurityAccess(work);
                break;
            case DCM_SID_ROUTINE:
                Dcm_RoutineControl(work);
                break;
            default:
                Dcm_DispatchDem(work);
                break;
        }
    }
}

static DCM_SEC_CODE void
Dcm_ProcessBase(Dcm_WorkType *work)
{
    if (((work->request[0] == DCM_SID_SESSION) || (work->request[0] == DCM_SID_TESTER)) &&
        (work->message.reqDataLen >= 1u))
    {
        work->message.msgAddInfo.suppressPosResponse  = ((work->message.reqData[0] & DCM_SPRMIB) != 0u) ? 1u : 0u;
        work->message.reqData[0]                     &= DCM_SUBFUNCTION;
    }
    if (work->request[0] == DCM_SID_READ)
    {
        Dcm_ReadData(work);
    }
    else if (work->request[0] == DCM_SID_SESSION)
    {
        Dcm_SessionRequest(work);
    }
    else if (work->request[0] == DCM_SID_TESTER)
    {
        if (work->message.reqDataLen == 0u)
        {
            Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
        }
        else if (work->message.reqData[0] != 0u)
        {
            Dcm_Negative(work, DCM_E_SUBFUNCTIONNOTSUPPORTED);
        }
        else if (work->message.reqDataLen != 1u)
        {
            Dcm_Negative(work, DCM_E_INCORRECTMESSAGELENGTHORINVALIDFORMAT);
        }
        else
        {
            work->response[0]        = DCM_POSITIVE_TP;
            work->message.resData[0] = 0u;
            work->message.resDataLen = 1u;
        }
    }
    else if (
        ((work->request[0] >= DCM_RESPONSE_LOW_MIN) && (work->request[0] <= DCM_RESPONSE_LOW_MAX)) ||
        (work->request[0] >= DCM_RESPONSE_HIGH_MIN))
    {
        /* SWS_Dcm_00084: the selected DcmRespondAllRequest is
         * false. */
    }
    else
    {
        Dcm_Negative(work, DCM_E_SERVICENOTSUPPORTED);
    }
}

static DCM_SEC_CODE void
Dcm_Process(Dcm_WorkType *work)
{
    const Dcm_ServiceConfigType *service = Dcm_ExtendedService(work);
    if (work->polling_clear == TRUE)
    {
        Dcm_DispatchDem(work);
    }
    else if (service != NULL_PTR)
    {
        Dcm_DispatchExtended(work, service);
    }
    else
    {
        Dcm_ProcessBase(work);
    }
}

/* Called inside DCM_STATE; the resulting payloads belong only to
 * this executor. */
static DCM_SEC_CODE void
Dcm_PrepareWork(void)
{
    Dcm_WorkType *const work = &dcm_work;
    PduLengthType       i;
    work->polling_clear                          = (dcm_s == DCM_PENDING_CLEAR);
    work->pending_clear                          = FALSE;
    work->control                                = 0u;
    work->prog                                   = (Dcm_ProgConditionsType){0};
    work->setting_changed                        = FALSE;
    work->setting_off                            = FALSE;
    dcm_s                                        = DCM_PROCESSING;
    work->configuration                          = dcm_configuration;
    work->generation                             = dcm_generation;
    work->message.reqData                        = &work->request[1];
    work->message.reqDataLen                     = (Dcm_MsgLenType)request_length - 1u;
    work->message.resData                        = &work->response[1];
    work->message.resDataLen                     = 0u;
    work->message.msgAddInfo.reqType             = (active_receive == Dcm_ActiveConnection()->receive) ? 0u : 1u;
    work->message.msgAddInfo.suppressPosResponse = 0u;
    work->message.resMaxDataLen                  = (Dcm_MsgLenType)dcm_configuration->buffer_length - 1u;
    work->message.idContext                      = 0u;
    work->message.dcmRxPduId                     = active_receive;
    work->response[0]                            = 0u;
    work->session                                = dcm_ses;
    work->session_revision                       = session_revision;
    work->level                                  = dcm_security;
    work->seed_row                               = dcm_seed_row;
    work->pending_session                        = 0u;
    work->cancelled                              = FALSE;
    /* Snapshot the SID and subfunction byte explicitly. The length
     * guards below decide whether that byte belongs to this
     * request. Both source slots are static. */
    work->request[0] = dcm_request[0];
    work->request[1] = dcm_request[1];
    for (i = 2u; i < request_length; ++i)
    {
        work->request[i] = dcm_request[i];
    }
}

/* Called inside DCM_STATE. A pending confirmation keeps the Rx request reserved. */
static DCM_SEC_CODE void
Dcm_SettleClear(void)
{
    const Dcm_WorkType *const work = &dcm_work;
    dcm_clear_pending              = work->pending_clear;
    if (work->polling_clear == TRUE)
    {
        if (dcm_clear_wait > 0u)
        {
            --dcm_clear_wait;
        }
        if ((dcm_clear_silent == TRUE) || ((dcm_clear_pending == TRUE) && (dcm_clear_wait != 0u)))
        {
            response_length = 0u;
        }
    }
    if (dcm_clear_pending == TRUE)
    {
        if (response_length > 0u)
        {
            dcm_clear_wait = work->configuration->uds->p2_star_ticks;
            p2_remaining   = dcm_configuration->p2_ticks;
        }
        else
        {
            dcm_s = DCM_PENDING_CLEAR;
        }
    }
    else
    {
        dcm_clear_silent = FALSE;
    }
}

/* SWS_Dcm_00001: silence these negative results for functional requests. */
static DCM_SEC_CODE boolean
Dcm_Suppressed(const Dcm_WorkType *work)
{
    boolean suppressed = (work->message.msgAddInfo.suppressPosResponse == 1u);
    if (work->response[0] == DCM_NEGATIVE)
    {
        const uint8 code = work->response[2];
        suppressed       = (work->message.msgAddInfo.reqType == 1u) &&
            ((code == DCM_E_SERVICENOTSUPPORTED) || (code == DCM_E_SUBFUNCTIONNOTSUPPORTED) ||
             (code == DCM_E_REQUESTOUTOFRANGE) || (code == DCM_E_SUBFUNCTIONNOTSUPPORTEDINACTIVESESSION) ||
             (code == DCM_E_SERVICENOTSUPPORTEDINACTIVESESSION));
    }
    return suppressed;
}

static DCM_SEC_CODE void
Dcm_CompleteWork(void)
{
    const Dcm_WorkType *const work = &dcm_work;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_generation == work->generation) && (dcm_s == DCM_PROCESSING))
    {
        dcm_pending_session      = (session_change_cancelled == TRUE) ? 0u : work->pending_session;
        const boolean suppressed = Dcm_Suppressed(work);
        response_length =
            ((work->response[0] == 0u) || suppressed) ? 0u : (PduLengthType)(work->message.resDataLen + 1u);
        if (work->setting_changed == TRUE)
        {
            dcm_dtc_off = work->setting_off;
        }
        if ((!session_change_cancelled) && (work->session_revision == session_revision))
        {
            if (work->control != 0u)
            {
                control_binding = work->configuration->uds->control;
            }
            pending_control = work->control;
            retained        = work->prog;
            if ((response_length == 0u) && (pending_control != 0u))
            {
                Dcm_ConfirmControl();
            }
        }
        Dcm_SettleClear();
        if (response_length > 0u)
        {
            for (PduLengthType i = 0u; i < response_length; ++i)
            {
                dcm_response[i] = work->response[i];
            }
            dcm_s      = DCM_RESPONSE;
            dcm_copied = 0u;
            confirmed  = 0u;
        }
        else if (dcm_clear_pending == FALSE)
        {
            if (dcm_pending_session != 0u)
            {
                Dcm_SetSession(dcm_pending_session);
            }
            Dcm_Release();
        }
        else
        {
            /* The next main cycle polls the accepted asynchronous clear. */
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
}

static DCM_SEC_CODE void
Dcm_ProcessRequest(void)
{
    boolean process = FALSE;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_s == DCM_REQUEST) || (dcm_s == DCM_PENDING_CLEAR))
    {
        Dcm_PrepareWork();
        process = TRUE;
    }
    SchM_Exit_Dcm_DCM_STATE();
    if (process == TRUE)
    {
        Dcm_Process(&dcm_work);
        Dcm_CompleteWork();
    }
}

/* An admitted Dem clear survives a failed transport response. Poll
 * it to completion so the Dem client can serve the next request. */
static DCM_SEC_CODE void
Dcm_FinishResponse(boolean success)
{
    if ((pending_control != 0u) && success)
    {
        Dcm_ConfirmControl();
    }
    else if (pending_control == DCM_STORE_THEN_RESET)
    {
        publish_control = DCM_CANCEL_RESET;
    }
    else
    {
        /* Failed transmissions cannot commit a mode change. */
    }
    if (dcm_clear_pending == TRUE)
    {
        dcm_clear_silent = (success == FALSE);
        dcm_s            = DCM_PENDING_CLEAR;
    }
    else
    {
        Dcm_Release();
    }
}

static DCM_SEC_CODE void
Dcm_TransmitResponse(void)
{
    boolean     send = FALSE;
    PduIdType   id   = 0u;
    PduInfoType info = {NULL_PTR, NULL_PTR, 0u};
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_s == DCM_RESPONSE) && (communication[active_connection] == DCM_FULL_COM) && (dcm_lower == DCM_LOWER_IDLE))
    {
        dcm_s              = DCM_TRANSMITTING;
        dcm_lower          = DCM_LOWER_CALLING;
        dcm_lower_transmit = Dcm_ActiveConnection()->transmit;
        id                 = Dcm_ActiveConnection()->router_transmit;
        info.SduLength     = response_length;
        send               = TRUE;
    }
    SchM_Exit_Dcm_DCM_STATE();
    /* The admission is committed above: a later mode change or Init
     * only affects the next admission, and this call keeps its
     * reserved TP identity until it is confirmed. */
    if (send == TRUE)
    {
        const Std_ReturnType result = PduR_DcmTransmit(id, &info);
        SchM_Enter_Dcm_DCM_STATE();
        if (dcm_lower == DCM_LOWER_SETTLED)
        {
            dcm_lower = DCM_LOWER_IDLE;
        }
        else if (result == E_OK)
        {
            dcm_lower = DCM_LOWER_AWAITING;
        }
        else
        {
            dcm_lower = DCM_LOWER_IDLE;
            if (dcm_s == DCM_TRANSMITTING)
            {
                /* SWS_Dcm_00118: neither a refusal nor an error
                 * confirmation is retried. */
                Dcm_FinishResponse(FALSE);
            }
        }
        SchM_Exit_Dcm_DCM_STATE();
    }
}

static DCM_SEC_CODE void
Dcm_Mode(uint8 NetworkId, uint8 mode)
{
    SchM_Enter_Dcm_DCM_STATE();
    if (dcm_configuration != NULL_PTR)
    {
        for (uint32 i = 0u; (i < CANTP_CONNECTION_CAPACITY) && (i < dcm_configuration->connection_count); ++i)
        {
            if (NetworkId == dcm_configuration->connections[i].channel)
            {
                communication[i] = mode;
            }
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"

#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
/* Dcm_Init has established the selected connection. Keep the response reserved
 * until ComM grants FullCom. Only a successful confirmation consumes the record. */
static DCM_SEC_CODE void
Dcm_WarmStart(const Dcm_ProgConditionsType *prog)
{
    const Dcm_ControlConfigType *binding = dcm_configuration->uds->control;
    const boolean programming = (prog->Sid == DCM_SID_SESSION) && (prog->SubFncId == 2u) && (binding->boot != 0u);
    const boolean reset       = (prog->Sid == DCM_SID_ECU_RESET) && ((prog->SubFncId == 1u) || (prog->SubFncId == 3u));
    boolean       selected    = FALSE;
    for (uint16 i = 0u; i < binding->count; ++i)
    {
        const Dcm_SubAccessType *rule = &binding->rules[i];
        if ((rule->sid == prog->Sid) && (rule->sub == prog->SubFncId))
        {
            selected = TRUE;
        }
    }
    if (selected && (programming || reset) && (prog->ReprogrammingRequest == programming) &&
        (prog->ConnectionId == binding->connection) && (prog->TesterAddress == binding->tester))
    {
        control_binding = binding;
        dcm_diagnostic  = TRUE;
        ++pending_active;
        if (prog->ResponseRequired)
        {
            dcm_response[0] = prog->Sid + DCM_POS_RESP_OFFSET;
            dcm_response[1] = prog->SubFncId;
            response_length = 2u;
            if (programming)
            {
                dcm_response[2] = (uint8)(dcm_configuration->p2_ms / 256u);
                dcm_response[3] = (uint8)(dcm_configuration->p2_ms % 256u);
                dcm_response[4] = (uint8)((dcm_configuration->p2_star_ms / 10u) / 256u);
                dcm_response[5] = (uint8)((dcm_configuration->p2_star_ms / 10u) % 256u);
                response_length = 6u;
            }
            pending_control = DCM_CLEAR_RETAINED;
            dcm_s           = DCM_RESPONSE;
        }
        else
        {
            publish_control = DCM_CLEAR_RETAINED;
            Dcm_Release();
        }
    }
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this supported library service. */
DCM_SEC_CODE void
Dcm_Init(const Dcm_ConfigType *ConfigPtr)
{
    Dcm_ProgConditionsType prog  = {0};
    Dcm_EcuStartModeType   start = DCM_COLD_START;
    if ((ConfigPtr != NULL_PTR) && (ConfigPtr->uds != NULL_PTR) && (ConfigPtr->uds->control != NULL_PTR) &&
        (ConfigPtr->uds->control->load != NULL_PTR))
    {
        start = ConfigPtr->uds->control->load(&prog);
    }
    SchM_Enter_Dcm_DCM_STATE();
    if ((ConfigPtr != NULL_PTR) && (ConfigPtr->p2_ticks > 0u) && (ConfigPtr->s3_ticks > 0u) &&
        (ConfigPtr->buffer_length >= 8u) && (ConfigPtr->buffer_length <= DCM_BUFFER_CAPACITY) &&
        ((PduLengthType)ConfigPtr->buffer_length == ConfigPtr->buffer_length) && (ConfigPtr->did != DCM_SESSION_DID) &&
        (Dcm_IsAvailability(ConfigPtr->did) == FALSE) && (ConfigPtr->authentication_mode != NULL_PTR) &&
        (ConfigPtr->connections != NULL_PTR) && (ConfigPtr->connection_count > 0u) &&
        (ConfigPtr->connection_count <= CANTP_CONNECTION_CAPACITY) && (Dcm_ValidServiceTables(ConfigPtr->uds) == TRUE))
    {
        dcm_configuration = ConfigPtr;
        ++dcm_generation;
        ++initialization;
        ++diagnostic_revision;
        dcm_s             = DCM_IDLE;
        active_enabled    = TRUE;
        dcm_diagnostic    = FALSE;
        pending_active    = 0u;
        active_connection = 0u;
        for (uint32 i = 0u; i < CANTP_CONNECTION_CAPACITY; ++i)
        {
            communication[i] = DCM_NO_COM;
        }
        pending_control = 0u;
        publish_control = 0u;
        Dcm_SetSession(DCM_DEFAULT_SESSION);
        for (uint16 i = 0u; i < DCM_SECURITY_CAPACITY; ++i)
        {
            dcm_attempts[i] = (Dcm_AttemptType){0u, 0u};
        }
        dcm_dtc_off              = FALSE;
        dcm_clear_pending        = FALSE;
        dcm_clear_silent         = FALSE;
        dcm_clear_wait           = 0u;
        dcm_pending_session      = 0u;
        session_change_cancelled = FALSE;
        s3_remaining             = 0u;
        p2_remaining             = 0u;
        request_length           = 0u;
        response_length          = 0u;
        dcm_received             = 0u;
        dcm_copied               = 0u;
        confirmed                = 0u;
        if (start == DCM_WARM_START)
        {
            Dcm_WarmStart(&prog);
        }
        if (dcm_lower == DCM_LOWER_AWAITING)
        {
            dcm_lower = DCM_LOWER_IDLE;
        }
        SchM_Exit_Dcm_DCM_STATE();
        Dcm_Publish();
    }
    else
    {
        SchM_Exit_Dcm_DCM_STATE();
        Dcm_ReportInitError();
    }
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and
 * error controls. */
DCM_SEC_CODE Std_ReturnType
Dcm_GetSecurityLevel(Dcm_SecLevelType *SecLevel)
{
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (SecLevel != NULL_PTR))
    {
        *SecLevel = dcm_security;
    }
    SchM_Exit_Dcm_DCM_STATE();
    return E_OK;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and
 * error controls. */
DCM_SEC_CODE Std_ReturnType
Dcm_GetSesCtrlType(Dcm_SesCtrlType *SesCtrlType)
{
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (SesCtrlType != NULL_PTR))
    {
        *SesCtrlType = dcm_ses;
    }
    SchM_Exit_Dcm_DCM_STATE();
    return E_OK;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and
 * error controls. */
DCM_SEC_CODE Std_ReturnType
Dcm_ResetToDefaultSession(void)
{
    SchM_Enter_Dcm_DCM_STATE();
    if (dcm_configuration != NULL_PTR)
    {
        Dcm_SetSession(DCM_DEFAULT_SESSION);
        dcm_pending_session      = 0u;
        pending_control          = 0u;
        session_change_cancelled = (dcm_s != DCM_IDLE);
        s3_remaining             = 0u;
        if ((dcm_s == DCM_IDLE) && (dcm_diagnostic == TRUE))
        {
            Dcm_Release();
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    Dcm_Publish();
    return E_OK;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and
 * error controls. */
DCM_SEC_CODE Std_ReturnType
Dcm_SetActiveDiagnostic(boolean active)
{
    SchM_Enter_Dcm_DCM_STATE();
    if (dcm_configuration != NULL_PTR)
    {
        active_enabled = active;
    }
    SchM_Exit_Dcm_DCM_STATE();
    return E_OK;
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this supported library service. */
DCM_SEC_CODE BufReq_ReturnType
Dcm_StartOfReception(PduIdType id, const PduInfoType *info, PduLengthType TpSduLength, PduLengthType *bufferSizePtr)
{
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    SchM_Enter_Dcm_DCM_STATE();
    const uint32 selected = Dcm_ReceptionConnection(id);
    if ((selected < CANTP_CONNECTION_CAPACITY) && (bufferSizePtr != NULL_PTR) && (TpSduLength > 0u) &&
        ((info == NULL_PTR) ||
         ((info->MetaDataPtr == NULL_PTR) && (info->SduLength <= TpSduLength) &&
          ((info->SduLength == 0u) || (info->SduDataPtr != NULL_PTR)))))
    {
        if (TpSduLength > dcm_configuration->buffer_length)
        {
            result = BUFREQ_E_OVFL;
        }
        else
        {
            if (active_connection != selected)
            {
                Dcm_Lock();
            }
            active_connection = selected;
            active_receive    = id;
            ++dcm_generation;
            request_length = TpSduLength;
            dcm_received   = 0u;
            dcm_s          = DCM_RECEIVING;
            *bufferSizePtr = (PduLengthType)dcm_configuration->buffer_length;
            result         = BUFREQ_OK;
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    return result;
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this supported library service. */
DCM_SEC_CODE BufReq_ReturnType
Dcm_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *bufferSizePtr)
{
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (id == active_receive) && (communication[active_connection] != DCM_NO_COM) &&
        (info != NULL_PTR) && (bufferSizePtr != NULL_PTR) &&
        ((info->SduLength == 0u) || (info->SduDataPtr != NULL_PTR)))
    {
        if ((dcm_s == DCM_RECEIVING) && (info->SduLength <= (request_length - dcm_received)))
        {
            PduLengthType i;
            for (i = 0u; i < info->SduLength; ++i)
            {
                dcm_request[dcm_received + i] = info->SduDataPtr[i];
            }
            dcm_received   += info->SduLength;
            *bufferSizePtr  = (PduLengthType)(dcm_configuration->buffer_length - dcm_received);
            result          = BUFREQ_OK;
        }
        else
        {
            /* A rejected copy preserves both the destination and the size output. */
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    return result;
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this supported library service. */
DCM_SEC_CODE void
Dcm_TpRxIndication(PduIdType id, Std_ReturnType result)
{
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (id == active_receive))
    {
        if (dcm_s == DCM_RECEIVING)
        {
            if ((result == E_OK) && (dcm_received == request_length) &&
                (communication[active_connection] != DCM_NO_COM))
            {
                dcm_s          = DCM_REQUEST;
                dcm_diagnostic = TRUE;
                if (active_enabled == TRUE)
                {
                    ++pending_active;
                }
                ++diagnostic_revision;
                p2_remaining = dcm_configuration->p2_ticks;
            }
            else
            {
                Dcm_Release();
            }
        }
        else
        {
            /* Late receive completion cannot process a retired request. */
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    Dcm_Publish();
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE void
Dcm_MainFunction(void)
{
    boolean owner = FALSE;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (dcm_actors.executing == FALSE) && (dcm_publishing == FALSE))
    {
        const Dcm_UdsConfigType *uds = dcm_configuration->uds;
        dcm_actors.executing         = TRUE;
        owner                        = TRUE;
        if (uds != NULL_PTR)
        {
            for (uint16 i = 0u; (i < uds->security_count) && (i < DCM_SECURITY_CAPACITY); ++i)
            {
                if (dcm_attempts[i].delay > 0u)
                {
                    --dcm_attempts[i].delay;
                    if ((dcm_attempts[i].delay == 0u) && (uds->security[i].reset_attempts == TRUE))
                    {
                        dcm_attempts[i].attempts = 0u;
                    }
                }
            }
        }
        if ((dcm_ses != DCM_DEFAULT_SESSION) && (dcm_s == DCM_IDLE) && (s3_remaining > 0u))
        {
            --s3_remaining;
            if (s3_remaining == 0u)
            {
                Dcm_SetSession(DCM_DEFAULT_SESSION);
                Dcm_Release();
            }
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    if (owner == TRUE)
    {
        Dcm_ProcessRequest();
        Dcm_TransmitResponse();
        SchM_Enter_Dcm_DCM_STATE();
        if ((dcm_s == DCM_RESPONSE) && (p2_remaining > 0u))
        {
            --p2_remaining;
            if (p2_remaining == 0u)
            {
                Dcm_FinishResponse(FALSE);
            }
        }
        dcm_actors.executing = FALSE;
        SchM_Exit_Dcm_DCM_STATE();
        Dcm_Publish();
    }
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE BufReq_ReturnType
Dcm_CopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *availableDataPtr)
{
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    SchM_Enter_Dcm_DCM_STATE();
    if ((dcm_configuration != NULL_PTR) && (id == Dcm_ActiveConnection()->transmit) && (dcm_s == DCM_TRANSMITTING) &&
        (info != NULL_PTR) && (availableDataPtr != NULL_PTR) &&
        ((info->SduLength == 0u) || (info->SduDataPtr != NULL_PTR)))
    {
        PduLengthType position     = dcm_copied;
        PduLengthType acknowledged = confirmed;
        boolean       valid        = TRUE;
        if (retry != NULL_PTR)
        {
            if (retry->TpDataState == TP_DATARETRY)
            {
                if (retry->TxTpDataCnt <= (dcm_copied - confirmed))
                {
                    position -= retry->TxTpDataCnt;
                }
                else
                {
                    valid = FALSE;
                }
            }
            else if (retry->TpDataState == TP_DATACONF)
            {
                acknowledged = dcm_copied;
            }
            else if (retry->TpDataState != TP_CONFPENDING)
            {
                valid = FALSE;
            }
            else
            {
                /* Pending data remains available for a bounded
                 * retry. */
            }
        }
        else
        {
            acknowledged = dcm_copied;
        }
        if (valid == TRUE)
        {
            if (info->SduLength > (response_length - position))
            {
                result = BUFREQ_E_BUSY;
            }
            else
            {
                PduLengthType i;
                for (i = 0u; i < info->SduLength; ++i)
                {
                    info->SduDataPtr[i] = dcm_response[position + i];
                }
                dcm_copied        = position + info->SduLength;
                confirmed         = (retry == NULL_PTR) ? dcm_copied : acknowledged;
                *availableDataPtr = response_length - dcm_copied;
                result            = BUFREQ_OK;
            }
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    return result;
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE void
Dcm_TpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    SchM_Enter_Dcm_DCM_STATE();
    if (((dcm_lower == DCM_LOWER_CALLING) || (dcm_lower == DCM_LOWER_AWAITING)) && (id == dcm_lower_transmit))
    {
        dcm_lower = (dcm_lower == DCM_LOWER_CALLING) ? DCM_LOWER_SETTLED : DCM_LOWER_IDLE;
        if (dcm_s == DCM_TRANSMITTING)
        {
            if ((result == E_OK) && (dcm_pending_session != 0u))
            {
                Dcm_SetSession(dcm_pending_session);
            }
            Dcm_FinishResponse(result == E_OK);
        }
    }
    SchM_Exit_Dcm_DCM_STATE();
    Dcm_Publish();
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE void
Dcm_ComM_NoComModeEntered(uint8 NetworkId)
{
    Dcm_Mode(NetworkId, DCM_NO_COM);
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE void
Dcm_ComM_SilentComModeEntered(uint8 NetworkId)
{
    Dcm_Mode(NetworkId, DCM_SILENT_COM);
}

/* MR12 RULE 8.7 VIOLATION: the no-diagnostic package retains this
 * supported library service. */
DCM_SEC_CODE void
Dcm_ComM_FullComModeEntered(uint8 NetworkId)
{
    Dcm_Mode(NetworkId, DCM_FULL_COM);
}
#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
