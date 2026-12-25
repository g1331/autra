/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Target.c
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Single-owner ECU target: lifecycle, input mailbox and output
 *             tickets on native hosts.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Ecu_Target.h"
#include "Ecu_TargetConfig.h"
#include "Ecu_Execution.h"
#include "Os_IntegrationHooks.h"
#include "Os_Backend.h"
#include "Can_Host.h"
#include "Autra_CanHelpers.h"
#include "Can_Cfg.h"
#include "Ecu_ProfileConfig.h"
#include "Ecu_Config.h"
#include "CanIf.h"
#include "CanTp.h"
#include "CanTp_Internal.h"
#include "Ecu_HostBusSM.h"
#include "Com.h"
#include "Com_Internal.h"
#include "Dcm.h"
#include "LSduR.h"
#include "Os_Mailbox.h"
#include "PduR.h"
#include "Rte_Main.h"
#if (ECU_CANSM_ENABLED == STD_ON) || (ECU_LINIF_ENABLED == STD_ON)
#include "ComM_Internal.h"
#endif
#if (ECU_CANSM_ENABLED == STD_ON)
#include "BswM_CanSM.h"
#include "CanSM.h"
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#include "Nm.h"
#endif
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
#include "ComM_EcuM.h"
#include "Lin_Cfg.h"
#include "Lin_Host.h"
#include "LinIf.h"
#include "LinIf_Cfg.h"
#if (ECU_LINSM_ENABLED == STD_ON)
#include "LinSM.h"
#include "LinSM_Cfg.h"
#endif
#endif
#include <string.h>
#include "Ecu_HostPolicyTypes.h"
#include "Ecu_HostFramePolicy.h"
#if (ECU_CANSM_ENABLED == STD_ON)
#include "Ecu_HostNetworkPolicy.h"
#endif
#include "SchM_Can.h"

/* ============================================================================
 *  [02] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    uint64_t  epoch;
    uint64_t  output_ticket;
    uint32_t  can_id;
    PduIdType pdu;
    uint8_t   kind;
    uint8_t   dlc;
    uint8_t   data[8];
} Ecu_InputType;
/* C99 checked storage for one complete mailbox payload. */
typedef Ecu_InputType Ecu_MailboxInputType[(sizeof(Ecu_InputType) <= OS_INPUT_PAYLOAD) ? 1 : -1];
typedef struct
{
    volatile Os_Atomic32Type state;
    Ecu_OutputRecordType     record;
    uint64_t                 driver_token;
} Ecu_OutputSlotType;

typedef struct
{
    volatile Os_Atomic32Type state;
    Ecu_ProtocolRecordType   record;
} Ecu_ProtocolSlotType;
#if (ECU_LINIF_ENABLED == STD_ON)
typedef struct
{
    volatile Os_Atomic32Type state;
    Ecu_LinFrameRecordType   record;
} Ecu_LinFrameSlotType;
#endif

/* ============================================================================
 *  [03] PRIVATE DATA
 * ============================================================================ */

/* Process-local target: zero-initialized once; Prepare never resets these queues.
 * Atomic lifecycle/native-owner and slot states publish cross-thread payloads.
 * Native identity is immutable after native_owner reaches 2. Output slots advance
 * 0 free -> 1 published -> 2 taken -> 3 confirmation admitted -> 0 owner-retired.
 * Batch ownership advances 0 free -> 1 native writing -> 2 published -> 3 owner
 * executing -> 4 awaiting quiescence -> 5 complete -> 0 native consumed.
 * Ordinary epoch/cycle/output-writer state is accessed only by the ECU owner.
 * Native reader/confirmation indices are accessed only by the bound producer.
 */
static volatile Os_Atomic32Type lifecycle; /**< Atomic target lifecycle; Prepare claims zero once. */
/* Accessed only by the native producer after its atomic identity publication. */
static uint64_t                 native_input_epoch;  /**< Native-only last admitted epoch, ms. */
static uint64_t                 native_batch_ticket; /**< Native-only last admitted batch identity. */
static volatile Os_Atomic32Type batch_state;         /**< Atomic batch handoff state, 0..5; no Prepare reset. */
static uint64_t                 batch_epoch;         /**< Published batch epoch, ms; protected by batch_state. */
static uint16_t                 batch_count;         /**< Published frame count, 0..256; protected by batch_state. */
static uint8_t                  batch_needs_tick;    /**< Native-published tick flag; batch_state handoff. */
static Ecu_BatchFrameType       batch_frames[ECU_BATCH_CAPACITY]; /**< Payload protected by batch_state. */
static Ecu_BatchCompletionType  batch_completion;                 /**< Result protected by batch_state. */
static Os_HostThreadIdType      initialization_thread;            /**< Startup writes once before READY. */
static uint64_t                 epoch;           /**< Owner-only current logical epoch, ms; initially zero. */
static uint64_t                 processed_tick;  /**< Owner-only last processed tick ticket; initially zero. */
static uint64_t                 processed_epoch; /**< Owner-only last processed epoch, ms. */
static unsigned                 output_retire;   /**< Owner-only next retirement slot; initially zero. */
static unsigned                 output_pending;  /**< Owner-only outstanding output count; initially zero. */
/* Confirmations taken before their epoch's cycle, retired after it in order. */
static unsigned             output_deferred;                     /**< Owner-only confirmations deferred until cycle. */
static Ecu_OutputSlotType   outputs[ECU_TARGET_OUTPUT_CAPACITY]; /**< Atomic output slots. */
static Ecu_ProtocolSlotType protocol_failures[ECU_TARGET_OUTPUT_CAPACITY]; /**< Atomic failure slots. */
/* Highest generated bootstrap stage that began; retirement undoes only those. */
static uint8 bootstrap_reached; /**< Startup writes; stopped-owner shutdown reads. */
#if (ECU_CANSM_ENABLED == STD_ON)
static boolean bus_off_hold[CAN_CONTROLLER_CAPACITY]; /**< Indexed by controller slot, written by ECU owner. */
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
static Ecu_LinFrameSlotType     lin_frames[ECU_TARGET_OUTPUT_CAPACITY]; /**< Atomic LIN frame slots. */
static volatile Os_Atomic32Type lin_frames_dropped; /**< Count of LIN frames dropped on queue saturation. */
#endif

/* ============================================================================
 *  [04] PRIVATE FUNCTIONS
 * ============================================================================ */

static void
fail(void)
{
    (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_FAILED);
    ShutdownOS(E_OS_STATE);
}

static Os_Atomic32Type
load(volatile Os_Atomic32Type *value)
{
    return Os_HostAtomicLoad(value);
}

/* Owner-only writer; a full queue closes the target instead of dropping a record. */
static void
record_protocol_failure(Ecu_StatusType status)
{
    static unsigned       protocol_write; /**< Owner-only next failure publication slot; initially zero. */
    Ecu_ProtocolSlotType *slot = &protocol_failures[protocol_write];
    if (load(&slot->state) != 0)
    {
        fail();
    }
    slot->record.epoch  = epoch;
    slot->record.status = status;
    protocol_write      = (protocol_write + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
    (void)Os_HostAtomicExchange(&slot->state, 1);
}

static StatusType
native_context(void)
{
    static volatile Os_Atomic32Type native_owner;  /**< Atomic binding: 0 unbound, 1 writing, 2 ready. */
    static Os_HostThreadIdType      native_thread; /**< Native identity published by native_owner. */
    Os_Atomic32Type                 owner;
    StatusType                      status = E_OS_ACCESS;
    if (Ecu_TargetState() != ECU_TARGET_READY)
    {
        return E_OS_STATE;
    }
    if (Ecu_TargetIsOwner() != 0)
    {
        return E_OS_CALLEVEL;
    }
    owner = Os_HostAtomicCompareExchange(&native_owner, 1, 0);
    if (owner == 0)
    {
        native_thread = Os_HostThreadIdentity();
        (void)Os_HostAtomicExchange(&native_owner, 2);
        return E_OK;
    }
    if (owner == 2)
    {
        if (native_thread == Os_HostThreadIdentity())
        {
            status = E_OK;
        }
    }
    return status;
}
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
static void
stage(unsigned number)
{
    if (Ecu_TargetTestFailStage(number) != 0)
    {
        fail();
    }
}
#endif

#if (ECU_LINIF_ENABLED == STD_ON)
static boolean
host_lin_channel_exists(uint8_t lin_channel)
{
    boolean found = FALSE;
    for (uint8 i = 0u; i < Lin_Config.channel_count; ++i)
    {
        if (Lin_Config.channels[i].channel_id == lin_channel)
        {
            found = TRUE;
            break;
        }
    }
    return found;
}

static boolean
host_linif_comm_channel_exists(uint8_t comm_channel)
{
    boolean found = FALSE;
    for (uint8 i = 0u; i < LinIf_Config.channel_count; ++i)
    {
        if (LinIf_Config.channels[i].comm_channel == comm_channel)
        {
            found = TRUE;
            break;
        }
    }
    return found;
}

static uint8_t
host_linif_comm_for_lin(uint8_t lin_channel)
{
    uint8_t comm = 0u;
    for (uint8 i = 0u; i < LinIf_Config.channel_count; ++i)
    {
        if (LinIf_Config.channels[i].lin_channel == lin_channel)
        {
            comm = LinIf_Config.channels[i].comm_channel;
            break;
        }
    }
    return comm;
}

static void
ecu_lin_bus_event_observer(const Lin_BusEventType *event)
{
    static unsigned       lin_write; /**< Owner-only next LIN publication slot; initially zero. */
    LinIf_SlotContextType slot_ctx = {0};
    Ecu_LinFrameSlotType *slot;
    if (event == NULL_PTR)
    {
        return;
    }
    slot = &lin_frames[lin_write];
    if (load(&slot->state) != 0)
    {
        Os_Atomic32Type current = load(&lin_frames_dropped);
        if (current < INT32_MAX)
        {
            (void)Os_HostAtomicExchange(&lin_frames_dropped, current + 1);
        }
        return;
    }
    (void)memset(&slot->record, 0, sizeof(slot->record));
    slot->record.epoch        = epoch;
    slot->record.lin_channel  = event->channel;
    slot->record.comm_channel = host_linif_comm_for_lin(event->channel);
    slot->record.frame_id     = (uint8_t)((uint32_t)event->pid & (uint32_t)LIN_FRAME_ID_MASK);
    slot->record.pid          = event->pid;
    slot->record.cs_model     = (uint8_t)event->cs_model;
    slot->record.drc          = (uint8_t)event->drc;
    slot->record.dl           = event->length;
    if ((event->has_wire_bytes == TRUE) && (event->length > 0u) && (event->length <= LIN_MAX_SDU_LENGTH))
    {
        (void)memcpy(slot->record.data, event->sdu, event->length);
    }
    slot->record.checksum       = event->checksum;
    slot->record.status         = (uint8_t)event->status;
    slot->record.has_wire_bytes = (event->has_wire_bytes == TRUE) ? 1u : 0u;
    slot->record.payload_valid  = (event->payload_valid == TRUE) ? 1u : 0u;
    slot->record.is_sleep_frame = (event->is_sleep_frame == TRUE) ? 1u : 0u;
    if ((event->is_sleep_frame == FALSE) && (LinIf_GetCurrentSlotContext(event->channel, &slot_ctx) == E_OK) &&
        (slot_ctx.valid == TRUE))
    {
        slot->record.comm_channel    = slot_ctx.comm_channel;
        slot->record.has_slot        = 1u;
        slot->record.schedule_handle = slot_ctx.schedule_handle;
        slot->record.entry_index     = slot_ctx.entry_index;
    }
    lin_write = (lin_write + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
    (void)Os_HostAtomicExchange(&slot->state, 1);
    (void)Os_TargetNotifyNative();
}

static boolean
valid_lin_command(const Ecu_BatchFrameType *frame)
{
    boolean valid = FALSE;
    if (frame->kind == ECU_BATCH_LIN_RESP)
    {
        valid = host_lin_channel_exists(frame->channel) && (frame->id <= LIN_FRAME_ID_MASK) && (frame->dlc >= 1u) &&
            (frame->dlc <= LIN_MAX_SDU_LENGTH);
    }
    else if (frame->kind == ECU_BATCH_LIN_CLEAR)
    {
        valid = host_lin_channel_exists(frame->channel) && (frame->id <= LIN_FRAME_ID_MASK);
    }
    else if (frame->kind == ECU_BATCH_LIN_WAKEUP)
    {
        valid = host_lin_channel_exists(frame->channel);
    }
    else if (
        (frame->kind == ECU_BATCH_LIN_SCHED) || (frame->kind == ECU_BATCH_LIN_MODE_FULL) ||
        (frame->kind == ECU_BATCH_LIN_MODE_NO))
    {
        valid = host_linif_comm_channel_exists(frame->channel) && (frame->id <= UINT8_MAX);
    }
    else
    {
        /* Non-LIN command handled elsewhere. */
    }
    return valid;
}
#endif

static void
bootstrap(void)
{
    if (Ecu_StackBootstrap(&bootstrap_reached) != E_OK)
    {
        fail();
        return;
    }
#if (ECU_LINIF_ENABLED == STD_ON)
    Lin_HostRegisterEventObserver(&ecu_lin_bus_event_observer);
#endif
    (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_READY);
}

static void
prepare_startup(void)
{
    initialization_thread = Os_HostThreadIdentity();
#if (ECU_TARGET_PERSISTENCE == STD_ON)
    /* OS installs the alarms on return. The native producer still waits for READY. */
    if (Ecu_StackPrepare(&bootstrap_reached) != E_OK)
    {
        fail();
    }
#else
    bootstrap();
#endif
}

static StatusType
batch_time(uint64_t at, Os_TickCompletionType *completed)
{
    StatusType status;
    if (at < native_input_epoch)
    {
        return E_OS_VALUE;
    }
    status = Os_TargetTickCompletion(at, completed);
    if ((status == E_OS_ID) && (at != UINT64_C(0)))
    {
        status = Os_TargetTickCompletion(at - UINT64_C(1), completed);
    }
    return (status == E_OS_ID) ? E_OS_VALUE : ((status == E_OS_NOFUNC) ? E_OS_STATE : status);
}

static uint16_t
host_controller_slot(uint8_t driver)
{
    uint16_t slot = CAN_CONTROLLER_CAPACITY;
    for (uint16_t i = 0u; i < CAN_CONTROLLER_CAPACITY; ++i)
    {
        if (Ecu_Policy.can_config->controllers[i].controller == driver)
        {
            slot = i;
            break;
        }
    }
    return slot;
}
#if (ECU_CANSM_ENABLED == STD_ON)
static const Ecu_HostNetworkType *
find_network(uint8_t handle)
{
    const Ecu_HostNetworkType *network = NULL_PTR;
    for (size_t index = 0u; index < (sizeof(host_networks) / sizeof(host_networks[0])); ++index)
    {
        const Ecu_HostNetworkType *candidate = &host_networks[index];
        if (handle == candidate->network)
        {
            network = candidate;
            break;
        }
    }
    return network;
}
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
static boolean
nm_wake_matches(const Ecu_HostNmWakeType *route, uint32_t frame_id)
{
    if (route->filter == ECU_HOST_NM_WAKE_EXACT)
    {
        return frame_id == route->id;
    }
    const uint32_t flags_mask = ~AUTRA_CAN_ID_EXTENDED_MAX;
    if ((frame_id & flags_mask) != (route->id & flags_mask))
    {
        return FALSE;
    }
    const uint32_t raw  = frame_id & AUTRA_CAN_ID_EXTENDED_MAX;
    const uint32_t base = route->id & AUTRA_CAN_ID_EXTENDED_MAX;
    if (route->filter == ECU_HOST_NM_WAKE_RANGE)
    {
        return (raw >= base) && (raw <= route->limit);
    }
    if (route->filter == ECU_HOST_NM_WAKE_MASK)
    {
        return (raw & route->limit) == (base & route->limit);
    }
    return FALSE;
}

static Ecu_StatusType
wake_nm_receiver(const Ecu_BatchFrameType *frame)
{
    for (size_t i = 0u; i < (sizeof(host_nm_wake) / sizeof(host_nm_wake[0])); ++i)
    {
        const Ecu_HostNmWakeType *route = &host_nm_wake[i];
        if ((frame->channel == route->driver) && nm_wake_matches(route, frame->id))
        {
            const Ecu_HostNetworkType *network = find_network(route->network);
            const uint16_t             slot    = host_controller_slot(frame->channel);
            Can_ControllerStateType    mode;
            if ((slot >= CAN_CONTROLLER_CAPACITY) || (CanIf_GetControllerMode(network->can_if, &mode) != E_OK))
            {
                return ECU_ERR_CONTROLLER;
            }
            if ((mode != CAN_CS_STARTED) && !bus_off_hold[slot])
            {
                /* Simulate the transceiver wake-up: the first NM frame is now
                 * observable in receive-only mode. ComM owns the actual mode request. */
                Can_HostSetControllerMode(frame->channel, CAN_STOPPED);
                Can_MainFunction_Mode();
                Can_HostSetControllerMode(frame->channel, CAN_STARTED);
                Can_MainFunction_Mode();
                if (CanIf_SetPduMode(network->can_if, CANIF_TX_OFFLINE) != E_OK)
                {
                    return ECU_ERR_CONTROLLER;
                }
            }
            break;
        }
    }
    return ECU_OK;
}
#endif

static boolean
valid_network_command(const Ecu_BatchFrameType *frame)
{
    if ((frame->kind == ECU_BATCH_COMM_FULL) || (frame->kind == ECU_BATCH_COMM_NO))
    {
        const Ecu_HostNetworkType *network = find_network(frame->channel);
        return (network != NULL_PTR) && (network->user != COMM_NOT_USED_USER_ID);
    }
    if ((frame->kind == ECU_BATCH_BUS_OFF_HOLD) || (frame->kind == ECU_BATCH_BUS_OFF_CLEAR))
    {
        for (size_t index = 0u; index < (sizeof(host_cansm_drivers) / sizeof(host_cansm_drivers[0])); ++index)
        {
            if (frame->channel == host_cansm_drivers[index])
            {
                return TRUE;
            }
        }
    }
    return FALSE;
}

static Ecu_StatusType
host_set_bus_off_hold(uint8_t driver, boolean hold)
{
    const uint16_t slot   = host_controller_slot(driver);
    Ecu_StatusType status = ECU_ERR_CONTROLLER;
    if (slot < CAN_CONTROLLER_CAPACITY)
    {
        bus_off_hold[slot] = hold;
        status             = ECU_OK;
    }
    return status;
}
#endif

static boolean
host_can_if_controller(uint8 channel, uint8 *controller)
{
    const uint16_t slot  = host_controller_slot(channel);
    const boolean  valid = (slot < CAN_CONTROLLER_CAPACITY) && (controller != NULL_PTR);
    if (valid)
    {
        *controller = Ecu_Policy.can_config->controllers[slot].can_if;
    }
    return valid;
}

static int
host_frame_shape(uint8 channel, uint32 id, uint8 dlc)
{
    int            result = 0;
    const uint16_t slot   = host_controller_slot(channel);
    const boolean  fd     = (id & AUTRA_CAN_ID_FD_FLAG) != 0u;
    if ((slot < CAN_CONTROLLER_CAPACITY) && Autra_CanIsValidId(id) && Autra_CanIsWireLength(id, dlc) &&
        ((!fd) || (Ecu_Policy.can_config->controllers[slot].data_bitrate != 0u)))
    {
        result = 1;
        for (uint32 i = 0u; i < (sizeof(frame_policies) / sizeof(frame_policies[0])); ++i)
        {
            const Ecu_HostFramePolicyType *frame = &frame_policies[i];
            if ((frame->channel == channel) &&
                ((frame->id == id) || (frame->dual && (frame->id == (id & ~AUTRA_CAN_ID_FD_FLAG)))))
            {
                result = 0;
                if (frame->receive)
                {
                    if (frame->variable ? ((dlc > 0u) && (dlc <= frame->length))
                                        : ((dlc == frame->length) || (fd && (dlc > frame->length))))
                    {
                        result = 1;
                    }
                    break;
                }
            }
        }
    }
    return result;
}

/* Completes the oldest confirmed output; its ticket and PDU are already proven. */
static void
retire_output(void)
{
    Ecu_OutputSlotType *slot         = &outputs[output_retire];
    const uint64_t      driver_token = slot->driver_token;
    const PduIdType     pdu          = slot->record.pdu;
    const uint8         channel      = slot->record.channel;
    --output_pending;
    output_retire = (output_retire + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
    (void)Os_HostAtomicExchange(&slot->state, 0);
    /* The output ticket proof establishes real write/flush completion.
     * A cancelled token is discarded even after the same PDU ID is reused. */
    if (Can_HostCompleteTransmitFor(channel, pdu, driver_token) == CAN_BUSY)
    {
        fail();
    }
    Can_MainFunction_Write();
}

static Ecu_StatusType
consume_can_frame_input(const Ecu_BatchFrameType *frame)
{
    Ecu_StatusType status = ECU_OK;
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
    status = wake_nm_receiver(frame);
    if (status != ECU_OK)
    {
        return status;
    }
#endif
    status = Ecu_Policy.ingress(frame->channel, frame->id, frame->dlc, frame->data);
    Ecu_ComReceptionBeforeMain(batch_epoch > processed_epoch);
    Ecu_CanTpReceptionBeforeMain(batch_epoch > processed_epoch);
    Can_MainFunction_Read();
    Ecu_CanTpReceptionBeforeMain(FALSE);
    return status;
}

#if (ECU_LINIF_ENABLED == STD_ON)
static Ecu_StatusType
consume_lin_mode_input(const Ecu_BatchFrameType *frame)
{
#if (ECU_LINSM_ENABLED == STD_ON)
    const ComM_ModeType requested =
        (frame->kind == ECU_BATCH_LIN_MODE_FULL) ? COMM_FULL_COMMUNICATION : COMM_NO_COMMUNICATION;
    return (LinSM_RequestComMode(frame->channel, requested) == E_OK) ? ECU_OK : ECU_ERR_CONTROLLER;
#else
    const Std_ReturnType res =
        (frame->kind == ECU_BATCH_LIN_MODE_FULL) ? LinIf_Wakeup(frame->channel) : LinIf_GotoSleep(frame->channel);
    return (res == E_OK) ? ECU_OK : ECU_ERR_CONTROLLER;
#endif
}

static Ecu_StatusType
consume_lin_batch_input(const Ecu_BatchFrameType *frame)
{
    Ecu_StatusType status = ECU_OK;
    switch (frame->kind)
    {
        case ECU_BATCH_LIN_RESP:
            if (Lin_HostSetSlaveResponse(
                    frame->channel,
                    (uint8)frame->id,
                    frame->data,
                    frame->dlc,
                    (frame->flags != 0u) ? TRUE : FALSE) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
            break;
        case ECU_BATCH_LIN_CLEAR:
            if (Lin_HostClearSlaveResponse(frame->channel, (uint8)frame->id) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
            break;
        case ECU_BATCH_LIN_WAKEUP:
            if (Lin_HostTriggerWakeup(frame->channel) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
            break;
        case ECU_BATCH_LIN_SCHED:
#if (ECU_LINSM_ENABLED == STD_ON)
            if (LinSM_ScheduleRequest(frame->channel, (LinIf_SchHandleType)frame->id) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
#else
            if (LinIf_ScheduleRequest(frame->channel, (LinIf_SchHandleType)frame->id) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
#endif
            break;
        case ECU_BATCH_LIN_MODE_FULL:
        case ECU_BATCH_LIN_MODE_NO:
            status = consume_lin_mode_input(frame);
            break;
        default:
            status = ECU_ERR_CONFIG;
            break;
    }
    return status;
}
#endif

static Ecu_StatusType
consume_batch_input(const Ecu_BatchFrameType *frame)
{
    Ecu_StatusType status = ECU_OK;
    switch (frame->kind)
    {
        case ECU_BATCH_FRAME:
            status = consume_can_frame_input(frame);
            break;
        case ECU_BATCH_STOPPED:
            Can_HostSetControllerMode(frame->channel, CAN_STOPPED);
            break;
        case ECU_BATCH_OFFLINE:
        {
            uint8 controller;
            if ((!host_can_if_controller(frame->channel, &controller)) ||
                (Ecu_HostBusSM_HostOffline(controller) != E_OK))
            {
                status = ECU_ERR_CONTROLLER;
            }
            break;
        }
        case ECU_BATCH_BUS_OFF:
            Can_HostSetControllerMode(frame->channel, CAN_BUS_OFF);
            Can_MainFunction_BusOff();
            break;
        case ECU_BATCH_STARTED:
            Can_HostSetControllerMode(frame->channel, CAN_STARTED);
            break;
#if (ECU_CANSM_ENABLED == STD_ON)
        case ECU_BATCH_COMM_FULL:
        case ECU_BATCH_COMM_NO:
        {
            const Ecu_HostNetworkType *network = find_network(frame->channel);
            const ComM_ModeType        requested =
                (frame->kind == ECU_BATCH_COMM_FULL) ? COMM_FULL_COMMUNICATION : COMM_NO_COMMUNICATION;
            if (ComM_RequestComMode(network->user, requested) != E_OK)
            {
                status = ECU_ERR_CONTROLLER;
            }
            break;
        }
        case ECU_BATCH_BUS_OFF_HOLD:
        case ECU_BATCH_BUS_OFF_CLEAR:
            status = host_set_bus_off_hold(frame->channel, frame->kind == ECU_BATCH_BUS_OFF_HOLD);
            break;
#endif
        default:
#if (ECU_LINIF_ENABLED == STD_ON)
            status = consume_lin_batch_input(frame);
#else
            status = ECU_ERR_CONFIG;
#endif
            break;
    }
    return status;
}

static void
consume(const Ecu_InputType *input)
{
    if (input->kind == 1u)
    {
        if ((input->epoch < epoch) || ((input->epoch - epoch) > UINT64_C(1)))
        {
            fail();
        }
        epoch = input->epoch;
        /* Single-frame control has no receipt; only batches report input status. */
        (void)Can_Inject(input->can_id, input->dlc, input->data, epoch);
        Ecu_ComReceptionBeforeMain(input->epoch > processed_epoch);
        Ecu_CanTpReceptionBeforeMain(input->epoch > processed_epoch);
        Can_MainFunction_Read();
        Ecu_CanTpReceptionBeforeMain(FALSE);
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
        stage(11u);
#endif
        if (Can_HostFlush() != ECU_OK)
        {
            fail();
        }
    }
    else if (input->kind == 2u)
    {
        Ecu_OutputSlotType *slot = &outputs[(output_retire + output_deferred) % ECU_TARGET_OUTPUT_CAPACITY];
        if ((load(&slot->state) != 3) || (slot->record.ticket != input->output_ticket) ||
            (slot->record.pdu != input->pdu) || (output_deferred >= output_pending))
        {
            fail();
        }
        if (epoch > processed_epoch)
        {
            /* A frame sent before this epoch's cycle completes on the bus after
             * it, whenever the host thread happens to confirm it. */
            ++output_deferred;
        }
        else
        {
            retire_output();
        }
    }
    else if (input->kind == 3u)
    {
        uint16_t index;
        if ((load(&batch_state) != 2) || (input->output_ticket != batch_completion.ticket) ||
            (input->epoch != batch_epoch) || (batch_epoch < epoch) || ((batch_epoch - epoch) > UINT64_C(1)))
        {
            fail();
        }
        (void)Os_HostAtomicExchange(&batch_state, 3);
        epoch = batch_epoch;
        for (index = 0u; index < batch_count; ++index)
        {
            const Ecu_StatusType status = consume_batch_input(&batch_frames[index]);
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
            stage(11u);
#endif
            if (Can_HostFlush() != ECU_OK)
            {
                fail();
            }
            if ((status != ECU_OK) && (batch_completion.input_status == ECU_OK))
            {
                batch_completion.input_status = status;
            }
        }
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
        stage(12u);
#endif
        (void)Os_HostAtomicExchange(&batch_state, 4);
    }
    else
    {
        fail();
    }
}

static void
consume_pending_input(void)
{
    Os_InputRecordType record;
    StatusType         status = Os_TargetTakeInput(&record);
    while (status == E_OK)
    {
        Ecu_MailboxInputType input;
        if (record.length != sizeof(input[0]))
        {
            fail();
        }
        (void)memcpy((void *)&input[0], (const void *)record.data, sizeof(input[0]));
        consume(&input[0]);
        status = Os_TargetTakeInput(&record);
    }
    if (status != E_OS_NOFUNC)
    {
        fail();
    }
}

static void
run_cycle(EventMaskType hints, uint64_t ticket, uint64_t delivered)
{
    EventMaskType events = hints;
    EventMaskType tick_events;
    /* The captured tick may follow the initial event snapshot. Its
     * alarm events precede delivery; refresh them before the cycle. */
    StatusType event_status = GetEvent(ECU_TARGET_TASK, &tick_events);
    if (event_status == E_OK)
    {
        event_status = ClearEvent(tick_events & ECU_TARGET_EVENT_PERIODIC);
    }
    if (event_status != E_OK)
    {
        fail();
    }
    events |= tick_events & ECU_TARGET_EVENT_PERIODIC;
    if (delivered < epoch)
    {
        fail();
    }
    epoch = delivered;
#if (ECU_CANSM_ENABLED == STD_ON)
    for (uint16_t slot = 0u; slot < CAN_CONTROLLER_CAPACITY; ++slot)
    {
        const Can_ControllerConfigType *controller = &Ecu_Policy.can_config->controllers[slot];
        Can_ControllerStateType         mode;
        if (bus_off_hold[slot] && (CanIf_GetControllerMode(controller->can_if, &mode) == E_OK) &&
            (mode == CAN_CS_STARTED))
        {
            Can_HostSetControllerMode(controller->controller, CAN_BUS_OFF);
            Can_MainFunction_BusOff();
        }
    }
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
    for (uint8 i = 0u; i < LinIf_Config.channel_count; ++i)
    {
        const LinIf_ChannelConfigType *ch = &LinIf_Config.channels[i];
        if (Lin_CheckWakeup(ch->lin_channel) == E_OK)
        {
            ComM_EcuM_WakeUpIndication(ch->comm_channel);
#if (ECU_LINSM_ENABLED == STD_ON)
            LinSM_ChannelDiagStateType linsm_st = {0};
            if ((LinSM_GetChannelState(ch->comm_channel, &linsm_st) == E_OK) && (linsm_st.mode == LINSM_NO_COM) &&
                (linsm_st.wakeup_pending == FALSE))
            {
                (void)LinSM_RequestComMode(ch->comm_channel, COMM_FULL_COMMUNICATION);
            }
#endif
        }
    }
#endif
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
    stage(9u);
#endif
    if (Ecu_StackRunCycle(events) != E_OK)
    {
        fail();
    }
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
    stage(10u);
#endif
    processed_tick  = ticket;
    processed_epoch = delivered;
    while (output_deferred > 0u)
    {
        --output_deferred;
        retire_output();
    }
}

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

void
Ecu_TargetReportTransportTimeout(void)
{
    if (Ecu_TargetIsOwner() == 0)
    {
        fail();
    }
    else
    {
        record_protocol_failure(ECU_ERR_TP_TIMEOUT);
    }
}

uint8_t
Ecu_TargetState(void)
{
    Os_Atomic32Type state = load(&lifecycle);
    if (state == (Os_Atomic32Type)ECU_TARGET_READY)
    {
        if (Os_TargetReady() == 0)
        {
            state = (Os_Atomic32Type)ECU_TARGET_INITIALIZING;
        }
    }
    return (uint8_t)state;
}

int
Ecu_TargetIsOwner(void)
{
    int owned = 0;
    if (load(&lifecycle) == (Os_Atomic32Type)ECU_TARGET_INITIALIZING)
    {
        if (initialization_thread != 0u)
        {
            owned = (Os_HostThreadIdentity() == initialization_thread) ? 1 : 0;
        }
#if (ECU_TARGET_PERSISTENCE == STD_ON)
        if (owned == 0)
        {
            owned = (Os_BackendTaskOwner(ECU_TARGET_TASK) == 1) ? 1 : 0;
        }
#endif
    }
    else
    {
        if (Ecu_TargetState() == ECU_TARGET_READY)
        {
            owned = (Os_BackendTaskOwner(ECU_TARGET_TASK) == 1) ? 1 : 0;
        }
    }
    return owned;
}

void
Ecu_TargetAssertOwner(void)
{
    if (Ecu_TargetIsOwner() == 0)
    {
        fail();
    }
}

Std_ReturnType
Ecu_TargetCheckLifecycleContext(boolean starting)
{
    const Os_HookPhaseType phase = Os_HookContext();
#if (ECU_TARGET_PERSISTENCE == STD_ON)
    const boolean at_startup = (phase == OS_HOOK_STARTUP) ||
        ((load(&lifecycle) == (Os_Atomic32Type)ECU_TARGET_INITIALIZING) && (Os_BackendTaskOwner(ECU_TARGET_TASK) == 1));
#else
    const boolean at_startup = phase == OS_HOOK_STARTUP;
#endif
    return (((starting == TRUE) && at_startup) || ((starting == FALSE) && (phase == OS_HOOK_SHUTDOWN))) ? E_OK
                                                                                                        : E_NOT_OK;
}

/* MR12 RULE 8.7 VIOLATION: Retain the owner-checked clock export for delivered control programs;
 * callers must own this target; the private logical epoch remains owner-only. */
uint64_t
Ecu_TargetNow(void)
{
    Ecu_TargetAssertOwner();
    return epoch;
}

StatusType
Ecu_TargetTakeProtocolFailure(Ecu_ProtocolRecordType *record)
{
    static unsigned       protocol_read; /**< Native-only next failure consumption slot; initially zero. */
    StatusType            status;
    Ecu_ProtocolSlotType *slot = &protocol_failures[protocol_read];
    if (record == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    status = native_context();
    if (status == E_OK)
    {
        if (Os_HostAtomicCompareExchange(&slot->state, 2, 1) == 1)
        {
            *record = slot->record;
            (void)Os_HostAtomicExchange(&slot->state, 0);
            protocol_read = (protocol_read + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
        }
        else
        {
            status = E_OS_NOFUNC;
        }
    }
    return status;
}

StatusType
Ecu_TargetPrepare(void)
{
    StatusType status;
    if (Os_HostAtomicCompareExchange(
            &lifecycle,
            (Os_Atomic32Type)ECU_TARGET_INITIALIZING,
            (Os_Atomic32Type)ECU_TARGET_UNPREPARED) != (Os_Atomic32Type)ECU_TARGET_UNPREPARED)
    {
        return E_OS_STATE;
    }
    status = Os_TargetPrepare(&Ecu_OsConfig);
    if (status != E_OK)
    {
        (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_FAILED);
    }
    return status;
}
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void
StartupHook(void)
{
    prepare_startup();
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void
ShutdownHook(StatusType Error)
{
    Os_Atomic32Type state = (Error == E_OK) ? (Os_Atomic32Type)ECU_TARGET_CLOSED : (Os_Atomic32Type)ECU_TARGET_FAILED;
    if (Ecu_StackRetire(bootstrap_reached, Error) != E_OK)
    {
        (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_FAILED);
        Os_HostExit(E_OS_STATE);
    }
    (void)Os_HostAtomicExchange(&lifecycle, state);
    Ecu_TargetTestShutdown(Error);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#else
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void
ShutdownHook(StatusType Error)
{
    Os_Atomic32Type state = (Error == E_OK) ? (Os_Atomic32Type)ECU_TARGET_CLOSED : (Os_Atomic32Type)ECU_TARGET_FAILED;
    if (Ecu_StackRetire(bootstrap_reached, Error) != E_OK)
    {
        (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_FAILED);
        Os_HostExit(E_OS_STATE);
    }
    (void)Os_HostAtomicExchange(&lifecycle, state);
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
#endif

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
StatusType
Ecu_TargetPostFrame(uint64_t at, uint32_t id, uint8_t dlc, const uint8_t data[8], uint64_t *ticket)
{
    Ecu_InputType input = {0};
    StatusType    status;
    if ((data == NULL) || (ticket == NULL))
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    if ((!Autra_CanIsClassicalId(id)) || (dlc == 0u) || (dlc > 8u))
    {
        return E_OS_VALUE;
    }
    status = native_context();
    if (status == E_OK)
    {
        Os_TickCompletionType completed;
        if (at < native_input_epoch)
        {
            return E_OS_VALUE;
        }
        status = Os_TargetTickCompletion(at, &completed);
        if ((status == E_OS_ID) && (at != UINT64_C(0)))
        {
            status = Os_TargetTickCompletion(at - UINT64_C(1), &completed);
        }
        if (status != E_OK)
        {
            return (status == E_OS_ID) ? E_OS_VALUE : ((status == E_OS_NOFUNC) ? E_OS_STATE : status);
        }
        input.kind   = 1u;
        input.epoch  = at;
        input.can_id = id;
        input.dlc    = dlc;
        (void)memcpy(input.data, data, dlc);
        status = Os_TargetPostInput((const uint8_t *)&input, (uint8_t)sizeof(input), ticket);
        if (status == E_OK)
        {
            native_input_epoch = at;
        }
    }
    return status;
}
#if (ECU_CANSM_ENABLED == STD_ON)
StatusType
Ecu_TargetNetworkState(uint16_t ordinal, Ecu_HostNetworkStateType *state)
{
    if (ordinal >= (sizeof(host_networks) / sizeof(host_networks[0])))
    {
        return E_OS_NOFUNC;
    }
    if (state == NULL_PTR)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    const Ecu_HostNetworkType *network = &host_networks[ordinal];
    ComM_StateType             comm_state;
    ComM_ModeType              comm_mode;
    uint8                      cansm;
    uint8                      bor_count;
    uint8                      nm_state = 0u;
    if ((ComM_ReadNetwork(network->network, &comm_state, &comm_mode) != E_OK) ||
        (BswM_GetCanSMState(network->network, &cansm) != E_OK) ||
        (CanSM_GetBusOffCount(network->network, &bor_count) != E_OK))
    {
        return E_OS_STATE;
    }
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
    if (network->nm)
    {
        Nm_StateType current;
        Nm_ModeType  mode;
        if (Nm_GetState(network->network, &current, &mode) != E_OK)
        {
            return E_OS_STATE;
        }
        nm_state = (uint8)current;
    }
#endif
    *state = (Ecu_HostNetworkStateType){
        network->network,
        network->driver,
        comm_state,
        comm_mode,
        cansm,
        nm_state,
        bor_count};
    return E_OK;
}
#endif

#if (ECU_LINIF_ENABLED == STD_ON)
StatusType
Ecu_TargetTakeLinFrame(Ecu_LinFrameRecordType *record)
{
    static unsigned       lin_read; /**< Native-only next LIN consumption slot; initially zero. */
    StatusType            status;
    Ecu_LinFrameSlotType *slot = &lin_frames[lin_read];
    if (record == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    status = native_context();
    if (status == E_OK)
    {
        if (Os_HostAtomicCompareExchange(&slot->state, 2, 1) == 1)
        {
            *record = slot->record;
            (void)Os_HostAtomicExchange(&slot->state, 0);
            lin_read = (lin_read + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
        }
        else
        {
            status = E_OS_NOFUNC;
        }
    }
    return status;
}

StatusType
Ecu_TargetLinState(uint16_t ordinal, Ecu_HostLinStateType *state)
{
    if (ordinal >= LinIf_Config.channel_count)
    {
        return E_OS_NOFUNC;
    }
    if (state == NULL_PTR)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    const LinIf_ChannelConfigType *ch         = &LinIf_Config.channels[ordinal];
    Lin_ChannelDiagStateType       lin_st     = {0};
    LinIf_ChannelRuntimeStateType  linif_st   = {0};
    ComM_StateType                 comm_state = COMM_NO_COM_NO_PENDING_REQUEST;
    ComM_ModeType                  comm_mode  = COMM_NO_COMMUNICATION;
    (void)memset(state, 0, sizeof(*state));
    state->comm_channel = ch->comm_channel;
    state->lin_channel  = ch->lin_channel;
    if (Lin_HostGetChannelState(ch->lin_channel, &lin_st) == E_OK)
    {
        state->lin_status     = (uint8_t)lin_st.status;
        state->wakeup_support = (lin_st.wakeup_support == TRUE) ? 1u : 0u;
        state->wakeup_pending = (lin_st.wakeup_pending == TRUE) ? 1u : 0u;
    }
    else
    {
        state->lin_status = (uint8_t)LIN_NOT_OK;
    }
    if (LinIf_GetChannelRuntimeState(ch->comm_channel, &linif_st) == E_OK)
    {
        state->linif_operational  = (linif_st.operational == TRUE) ? 1u : 0u;
        state->active_schedule    = linif_st.active_schedule;
        state->requested_schedule = linif_st.pending_schedule;
        state->schedule_pending   = (linif_st.schedule_pending == TRUE) ? 1u : 0u;
        state->has_last_slot      = (linif_st.has_last_slot == TRUE) ? 1u : 0u;
        state->last_schedule      = linif_st.last_schedule;
        state->last_entry         = linif_st.last_entry;
        state->next_entry         = linif_st.next_entry;
        state->remaining_ticks    = linif_st.remaining_ticks;
    }
#if (ECU_LINSM_ENABLED == STD_ON)
    LinSM_ChannelDiagStateType linsm_st = {0};
    if (LinSM_GetChannelState(ch->comm_channel, &linsm_st) == E_OK)
    {
        state->linsm_mode        = linsm_st.mode;
        state->wakeup_pending_sm = (linsm_st.wakeup_pending == TRUE) ? 1u : 0u;
        state->sleep_pending_sm  = (linsm_st.sleep_pending == TRUE) ? 1u : 0u;
        if (linsm_st.schedule_pending == TRUE)
        {
            state->schedule_pending   = 1u;
            state->requested_schedule = linsm_st.pending_schedule;
        }
    }
#endif
    if (ComM_ReadNetwork(ch->comm_channel, &comm_state, &comm_mode) == E_OK)
    {
        state->comm_mode = (uint8_t)comm_mode;
    }
    state->dropped_frames = (uint32_t)load(&lin_frames_dropped);
    return E_OK;
}
#else
StatusType
Ecu_TargetTakeLinFrame(Ecu_LinFrameRecordType *record)
{
    if (record == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    return E_OS_NOFUNC;
}

StatusType
Ecu_TargetLinState(uint16_t ordinal, Ecu_HostLinStateType *state)
{
    (void)ordinal;
    if (state == NULL_PTR)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    return E_OS_NOFUNC;
}
#endif

StatusType
Ecu_TargetValidateFrames(const Ecu_BatchFrameType *frames, uint16_t count)
{
    uint16_t index;
    if ((frames == NULL) && (count != 0u))
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    if (count > ECU_BATCH_CAPACITY)
    {
        return E_OS_LIMIT;
    }
    for (index = 0u; index < count; ++index)
    {
        const Ecu_BatchFrameType *frame = &frames[index];
        uint8                     controller;
        if (frame->kind == ECU_BATCH_FRAME)
        {
            if (host_frame_shape(frame->channel, frame->id, frame->dlc) == 0)
            {
                return E_OS_VALUE;
            }
        }
        else if ((frame->kind >= ECU_BATCH_STOPPED) && (frame->kind <= ECU_BATCH_STARTED))
        {
            if (!host_can_if_controller(frame->channel, &controller))
            {
                return E_OS_VALUE;
            }
#if (ECU_CANSM_ENABLED == STD_ON)
        }
        else if (valid_network_command(frame))
        {
            /* The immutable policy proved the selected controller or ComM user. */
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
        }
        else if (valid_lin_command(frame))
        {
            /* The LIN configuration proved the target channel, ID, and payload length. */
#endif
        }
        else
        {
            return E_OS_VALUE;
        }
    }
    return E_OK;
}

void
Ecu_TargetAbortNative(StatusType reason)
{
    StatusType failure = (reason == E_OK) ? E_OS_STATE : reason;
    (void)Os_HostAtomicExchange(&lifecycle, (Os_Atomic32Type)ECU_TARGET_FAILED);
    Os_BackendRequestShutdown(failure);
    /* Fault controllers normally close first; blocked host IO must not keep
     * this failed process alive after the native watchdog has expired. */
    Os_HostSleepMs(1200u);
    Os_HostExit((uint32_t)failure);
}

StatusType
Ecu_TargetPostBatch(uint64_t at, const Ecu_BatchFrameType *frames, uint16_t count, uint64_t *ticket)
{
    Os_TickCompletionType completed;
    Ecu_InputType         input = {0};
    uint64_t              mailbox_ticket;
    StatusType            status;
    if (ticket == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    status = Ecu_TargetValidateFrames(frames, count);
    if (status != E_OK)
    {
        return status;
    }
    status = native_context();
    if (status != E_OK)
    {
        return status;
    }
    status = batch_time(at, &completed);
    if (status != E_OK)
    {
        return status;
    }
    if (native_batch_ticket == UINT64_MAX)
    {
        return E_OS_LIMIT;
    }
    if (Os_HostAtomicCompareExchange(&batch_state, 1, 0) != 0)
    {
        return E_OS_STATE;
    }
    batch_epoch      = at;
    batch_count      = count;
    batch_needs_tick = (at != completed.epoch) ? 1u : 0u;
    if (count != 0u)
    {
        (void)memcpy((void *)batch_frames, (const void *)frames, (size_t)count * sizeof(frames[0]));
    }
    batch_completion.ticket       = native_batch_ticket + UINT64_C(1);
    batch_completion.epoch        = at;
    batch_completion.input_count  = count;
    batch_completion.input_status = ECU_OK;
    input.kind                    = 3u;
    input.epoch                   = at;
    input.output_ticket           = batch_completion.ticket;
    (void)Os_HostAtomicExchange(&batch_state, 2);
    status = Os_TargetPostInput((const uint8_t *)&input, (uint8_t)sizeof(input), &mailbox_ticket);
    if (status == E_OK)
    {
        native_batch_ticket = batch_completion.ticket;
        native_input_epoch  = at;
        *ticket             = native_batch_ticket;
    }
    else
    {
        (void)Os_HostAtomicExchange(&batch_state, 0);
    }
    return status;
}

StatusType
Ecu_TargetBatchCompletion(uint64_t ticket, Ecu_BatchCompletionType *result)
{
    StatusType status;
    if (result == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    status = native_context();
    if (status != E_OK)
    {
        return status;
    }
    if ((ticket == UINT64_C(0)) || (ticket != native_batch_ticket))
    {
        return E_OS_ID;
    }
    if (load(&batch_state) != 5)
    {
        return E_OS_NOFUNC;
    }
    *result = batch_completion;
    (void)Os_HostAtomicExchange(&batch_state, 0);
    return E_OK;
}

sint32
Os_IntegrationTimingAuthorized(void)
{
    return (Ecu_SchMTimingActive() == TRUE) ? 1 : 0;
}

void
Os_IntegrationOnWaiting(TaskType id, EventMaskType pending, EventMaskType predicate)
{
    if ((id == ECU_TARGET_TASK) && (pending == 0u) && ((predicate & ECU_TARGET_EVENT_IO) != 0u))
    {
        if ((Os_MailboxQuiescent() != 0) && (output_pending == 0u))
        {
            if ((load(&batch_state) == 4) && ((batch_needs_tick == 0u) || (processed_tick == batch_epoch)))
            {
                (void)Os_HostAtomicCompareExchange(&batch_state, 5, 4);
            }
        }
    }
}

Ecu_StatusType
Ecu_TargetEnqueueTransmit(
    uint8          controller,
    PduIdType      pdu,
    uint32_t       id,
    uint8_t        dlc,
    const uint8_t *data,
    boolean        brs,
    uint32         data_phase_bitrate)
{
    static uint64_t     next_output_ticket; /**< Owner-only monotonic output identity; initially zero. */
    static unsigned     output_write;       /**< Owner-only next publication slot; initially zero. */
    Ecu_OutputSlotType *slot = &outputs[output_write];
    if (Ecu_TargetIsOwner() == 0)
    {
        return ECU_ERR_IO;
    }
    boolean writable = Autra_CanIsWireLength(id, dlc) && (data != NULL) && Autra_CanIsValidId(id) &&
        (next_output_ticket != UINT64_MAX);
    if (writable)
    {
        writable = load(&slot->state) == 0;
    }
    if (!writable)
    {
        fail();
        return ECU_ERR_IO;
    }
    slot->driver_token = Can_HostTransmitTokenFor(controller);
    if (slot->driver_token == UINT64_C(0))
    {
        fail();
        return ECU_ERR_IO;
    }
    ++next_output_ticket;
    slot->record.ticket             = next_output_ticket;
    slot->record.epoch              = epoch;
    slot->record.pdu                = pdu;
    slot->record.channel            = controller;
    slot->record.can_id             = id;
    slot->record.dlc                = dlc;
    slot->record.brs                = brs;
    slot->record.data_phase_bitrate = data_phase_bitrate;
    (void)memset(slot->record.data, 0, sizeof(slot->record.data));
    if (dlc != 0u)
    {
        (void)memcpy(slot->record.data, data, dlc);
    }
    ++output_pending;
    output_write = (output_write + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
    (void)Os_HostAtomicExchange(&slot->state, 1);
    /* The tick cannot complete before this confirmation; a failed wake only delays it
     * to the host's timed wait, and a signal failure already closes the target. */
    (void)Os_TargetNotifyNative();
    return ECU_OK;
}

StatusType
Ecu_TargetTakeOutput(Ecu_OutputRecordType *record)
{
    static unsigned     output_read; /**< Native-only next take slot; initially zero. */
    StatusType          status;
    Ecu_OutputSlotType *slot = &outputs[output_read];
    if (record == NULL)
    {
        return E_OS_ILLEGAL_ADDRESS;
    }
    status = native_context();
    if (status == E_OK)
    {
        if (Os_HostAtomicCompareExchange(&slot->state, 2, 1) != 1)
        {
            status = E_OS_NOFUNC;
        }
        else
        {
            *record     = slot->record;
            output_read = (output_read + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
        }
    }
    return status;
}

StatusType
Ecu_TargetConfirmOutput(uint64_t ticket, PduIdType pdu)
{
    static unsigned     output_confirm; /**< Native-only next confirmation slot; initially zero. */
    Ecu_OutputSlotType *slot  = &outputs[output_confirm];
    Ecu_InputType       input = {0};
    uint64_t            mailbox_ticket;
    StatusType          status = native_context();
    if (status != E_OK)
    {
        return status;
    }
    if ((load(&slot->state) != 2) || (slot->record.ticket != ticket) || (slot->record.pdu != pdu))
    {
        return E_OS_ID;
    }
    if (Os_HostAtomicCompareExchange(&slot->state, 3, 2) != 2)
    {
        return E_OS_STATE;
    }
    input.kind          = 2u;
    input.output_ticket = ticket;
    input.pdu           = pdu;
    status              = Os_TargetPostInput((const uint8_t *)&input, (uint8_t)sizeof(input), &mailbox_ticket);
    if (status == E_OK)
    {
        output_confirm = (output_confirm + 1u) % ECU_TARGET_OUTPUT_CAPACITY;
    }
    else if (Os_HostAtomicCompareExchange(&slot->state, 2, 3) != 3)
    {
        fail();
    }
    else
    {
        /* Mailbox refusal keeps the taken output available for a retry. */
    }
    return status;
}

void
Ecu_TargetTask(void)
{
    const EventMaskType mask = ECU_TARGET_EVENT_PERIODIC | ECU_TARGET_EVENT_IO | ECU_TARGET_EVENT_DATA_RECEIVED;
#if (ECU_TARGET_PERSISTENCE == STD_ON)
    bootstrap();
#endif
    for (;;)
    {
        EventMaskType events;
        uint64_t      ticket;
        uint64_t      delivered;
        unsigned      count;
        StatusType    status;
        Ecu_TargetAssertOwner();
        status = GetEvent(ECU_TARGET_TASK, &events);
        if (status == E_OK)
        {
            status = ClearEvent(events & mask);
        }
        if (status != E_OK)
        {
            fail();
        }
        /* Observe the delivered tick before draining: its producer published
         * this epoch's input first. A later tick belongs to the next iteration. */
        status = Os_TargetCurrentTick(&ticket, &delivered);
        consume_pending_input();
        if ((status == E_OK) && (ticket != processed_tick))
        {
            run_cycle(events, ticket, delivered);
        }
        else if ((status != E_OK) && (status != E_OS_NOFUNC))
        {
            fail();
        }
        else
        {
#if (ECU_TARGET_DATA_RECEIVED_ENABLED == STD_ON)
            if ((events & ECU_TARGET_EVENT_DATA_RECEIVED) != 0u)
            {
                Ecu_StackRunDataReceived(events);
            }
#endif
            /* No new tick; an already processed tick is not run again. */
        }
        if ((status == E_OK) && (output_pending == 0u))
        {
            if (Os_TargetCompleteTick(ticket) != E_OK)
            {
                fail();
            }
        }
        if (Os_TargetInputCount(&count) != E_OK)
        {
            fail();
        }
        if (count == 0u)
        {
            if (WaitEvent(mask) != E_OK)
            {
                fail();
            }
        }
    }
}
