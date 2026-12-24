/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      ecu_host_batch.c
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Host batch ECU control and network observations over standard
 *             streams.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Ecu_HostBridge.h"
#include "Ecu_TargetConfig.h"
#include "Ecu_ProfileConfig.h"
#include "Fls_HostStoreControl.h"
#include <stdlib.h>
#include <string.h>
#include "Can_GeneralTypes.h"
#include "Ecu_ComRejection.h"
#include "Os_Host.h"
#include "Os_HostIo.h"
#ifndef _WIN32
#include <errno.h>
#include <unistd.h>
#endif

/* ============================================================================
 *  [02] PRIVATE MACROS
 * ============================================================================ */

#if defined(DCM_RESTART_SUPPORT) && (DCM_RESTART_SUPPORT == STD_ON)
#define ECU_HOST_STORE_ENABLED STD_ON
#else
#define ECU_HOST_STORE_ENABLED ECU_TARGET_PERSISTENCE
#endif

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

/* The only input consumer owns this private platform read boundary. */
static int read_byte(char *byte)
{
#ifdef _WIN32
    DWORD count  = 0u;
    int   result = -1;
    if (ReadFile(GetStdHandle(STD_INPUT_HANDLE), byte, 1u, &count, NULL) != 0)
    {
        result = (int)count;
    }
    else if (GetLastError() == (DWORD)ERROR_BROKEN_PIPE)
    {
        result = 0;
    }
    else
    {
        /* Invalid handles and other read failures are not EOF. */
    }
    return result;
#else
    ssize_t count;
    do
    {
        errno = 0;
        count = read(STDIN_FILENO, byte, 1u);
    } while ((count < 0) && (errno == EINTR));
    return (count < 0) ? -1 : (int)count;
#endif
}

static void receipt(Os_HostTextType *text, const Ecu_HostBatchType *state, StatusType status)
{
    Os_HostTextAppend(text, (status == E_OK) ? "COMMIT_OK" : "COMMIT_ERROR");
    Os_HostTextField(text, " batch=", state->batch_id);
    Os_HostTextField(text, " epoch=", state->completed_epoch);
    Os_HostTextField(text, " sequence=", state->sequence);
    Os_HostTextField(text, " input_first=", state->first_input_sequence);
    Os_HostTextField(text, " inputs=", state->count);
    Os_HostTextField(text, " status=", status);
    Os_HostTextField(text, " input_status=", state->input_status);
    Os_HostTextField(text, " transport_status=", state->transport_status);
    Os_HostTextField(text, " transport_epoch=", state->transport_epoch);
    Os_HostTextField(text, " transport_count=", state->transport_count);
}
#if (ECU_CANSM_ENABLED == STD_ON)
static int write_network_states(const Ecu_HostBatchType *batch)
{
    for (uint16_t ordinal = 0u; ordinal < COMM_CHANNEL_CAPACITY; ++ordinal)
    {
        Ecu_HostNetworkStateType state;
        const StatusType         status = Ecu_TargetNetworkState(ordinal, &state);
        if (status == E_OS_NOFUNC)
        {
            break;
        }
        if (status != E_OK)
        {
            return 0;
        }
        char            storage[256];
        Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
        Os_HostTextField(&text, "NM_STATE epoch=", batch->completed_epoch);
        Os_HostTextField(&text, " batch=", batch->batch_id);
        Os_HostTextField(&text, " channel=", state.network);
        Os_HostTextField(&text, " controller=", state.controller);
        Os_HostTextField(&text, " comm_state=", state.comm_state);
        Os_HostTextField(&text, " comm_mode=", state.comm_mode);
        Os_HostTextField(&text, " cansm=", state.cansm);
        Os_HostTextField(&text, " cannm=", state.cannm);
        Os_HostTextField(&text, " bor_count=", state.bor_count);
        Os_HostTextByte(&text, '\n');
        if (Os_HostTextWrite(&text) == 0)
        {
            return 0;
        }
    }
    return 1;
}
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
static int write_lin_frame(
    const Ecu_LinFrameRecordType *frame,
    const Ecu_HostBatchType      *state,
    void                         *context)
{
    char            storage[384];
    Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
    (void)context;
    Os_HostTextField(&text, "LIN_FRAME epoch=", frame->epoch);
    Os_HostTextField(&text, " sequence=", state->sequence);
    Os_HostTextField(&text, " channel=", frame->lin_channel);
    Os_HostTextField(&text, " comm=", frame->comm_channel);
    Os_HostTextField(&text, " id=", frame->frame_id);
    Os_HostTextField(&text, " pid=", frame->pid);
    Os_HostTextField(&text, " cs=", frame->cs_model);
    Os_HostTextField(&text, " drc=", frame->drc);
    Os_HostTextField(&text, " length=", frame->dl);
    Os_HostTextField(&text, " status=", frame->status);
    Os_HostTextField(&text, " wire=", frame->has_wire_bytes);
    Os_HostTextField(&text, " valid=", frame->payload_valid);
    Os_HostTextField(&text, " sleep=", frame->is_sleep_frame);
    Os_HostTextField(&text, " checksum=", frame->checksum);
    Os_HostTextField(&text, " has_slot=", frame->has_slot);
    Os_HostTextField(&text, " schedule=", frame->schedule_handle);
    Os_HostTextField(&text, " entry=", frame->entry_index);
    Os_HostTextAppend(&text, " data=");
    if ((frame->has_wire_bytes == 0u) || (frame->dl == 0u))
    {
        Os_HostTextByte(&text, '-');
    }
    else
    {
        for (size_t i = 0u; i < (size_t)frame->dl; ++i)
        {
            Os_HostTextHex(&text, frame->data[i], 2u, 0);
        }
    }
    Os_HostTextByte(&text, '\n');
    return Os_HostTextWrite(&text);
}

static int write_lin_states(const Ecu_HostBatchType *batch)
{
    for (uint16_t ordinal = 0u; ordinal < 8u; ++ordinal)
    {
        Ecu_HostLinStateType state;
        const StatusType     status = Ecu_TargetLinState(ordinal, &state);
        if (status == E_OS_NOFUNC)
        {
            break;
        }
        if (status != E_OK)
        {
            return 0;
        }
        char            storage[384];
        Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
        Os_HostTextField(&text, "LIN_STATE epoch=", batch->completed_epoch);
        Os_HostTextField(&text, " batch=", batch->batch_id);
        Os_HostTextField(&text, " comm=", state.comm_channel);
        Os_HostTextField(&text, " channel=", state.lin_channel);
        Os_HostTextField(&text, " lin_status=", state.lin_status);
        Os_HostTextField(&text, " linif_op=", state.linif_operational);
        Os_HostTextField(&text, " linsm=", state.linsm_mode);
        Os_HostTextField(&text, " active_sched=", state.active_schedule);
        Os_HostTextField(&text, " req_sched=", state.requested_schedule);
        Os_HostTextField(&text, " sched_pending=", state.schedule_pending);
        Os_HostTextField(&text, " has_last=", state.has_last_slot);
        Os_HostTextField(&text, " last_sched=", state.last_schedule);
        Os_HostTextField(&text, " last_entry=", state.last_entry);
        Os_HostTextField(&text, " next_entry=", state.next_entry);
        Os_HostTextField(&text, " rem_ticks=", state.remaining_ticks);
        Os_HostTextField(&text, " wu_sup=", state.wakeup_support);
        Os_HostTextField(&text, " wu_pend=", state.wakeup_pending);
        Os_HostTextField(&text, " wu_sm=", state.wakeup_pending_sm);
        Os_HostTextField(&text, " sleep_sm=", state.sleep_pending_sm);
        Os_HostTextField(&text, " comm_mode=", state.comm_mode);
        Os_HostTextField(&text, " dropped=", state.dropped_frames);
        Os_HostTextByte(&text, '\n');
        if (Os_HostTextWrite(&text) == 0)
        {
            return 0;
        }
    }
    return 1;
}
#endif

static int write_output(
    const Ecu_OutputRecordType *output,
    const Ecu_HostBatchType    *state,
    StatusType                  status,
    void                       *context)
{
    char            storage[512];
    Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
    (void)context;
    if (output == NULL)
    {
#if (ECU_CANSM_ENABLED == STD_ON)
        if ((status == E_OK) && (state->negotiated == ECU_BATCH_VERSION_3) &&
            (write_network_states(state) == 0))
        {
            return 0;
        }
#endif
#if (ECU_LINIF_ENABLED == STD_ON)
        if ((status == E_OK) && (state->negotiated == ECU_BATCH_VERSION_3) &&
            (write_lin_states(state) == 0))
        {
            return 0;
        }
#endif
        receipt(&text, state, status);
    }
    else if ((!Can_IsWireLength(output->can_id, output->dlc)) || (!Can_IsValidId(output->can_id)))
    {
        text.failed = 1;
    }
    else
    {
        size_t index;
        Os_HostTextField(&text, "OUT epoch=", output->epoch);
        Os_HostTextField(&text, " sequence=", state->sequence);
        Os_HostTextField(&text, " ticket=", output->ticket);
        Os_HostTextField(&text, " pdu=", output->pdu);
        Os_HostTextField(&text, " channel=", output->channel);
        Os_HostTextAppend(
            &text,
            ((output->can_id & CAN_ID_EXTENDED_FLAG) != 0u) ? " format=EXTENDED"
                                                            : " format=STANDARD");
        Os_HostTextField(&text, " fd=", ((output->can_id & CAN_ID_FD_FLAG) != 0u) ? 1u : 0u);
        Os_HostTextField(&text, " id=", output->can_id & CAN_ID_EXTENDED_MAX);
        Os_HostTextField(&text, " length=", output->dlc);
        Os_HostTextAppend(&text, " data=");
        if (output->dlc == 0u)
        {
            Os_HostTextByte(&text, '-');
        }
        for (index = 0u; index < output->dlc; ++index)
        {
            Os_HostTextHex(&text, output->data[index], 2u, 0);
        }
    }
    Os_HostTextByte(&text, '\n');
    return Os_HostTextWrite(&text);
}

static int write_rejection(const Ecu_HostBatchType *state, StatusType status)
{
    char            storage[128];
    Os_HostTextType text = {storage, sizeof(storage), 0u, 0};
    Os_HostTextField(&text, "REJECT status=", status);
    Os_HostTextField(&text, " epoch=", state->completed_epoch);
    Os_HostTextField(&text, " sequence=", state->sequence);
    Os_HostTextByte(&text, '\n');
    return Os_HostTextWrite(&text);
}

/* Retain the exact byte count, including embedded NULs, and drain an oversized
 * line before refusing it. fgets/strlen would hide an invalid trailing suffix. */
static int read_line(char line[ECU_BATCH_LINE_CAPACITY], size_t *length)
{
    char   byte;
    int    received;
    size_t count    = 0u;
    int    overflow = 0;
    for (;;)
    {
        received = read_byte(&byte);
        if ((received != 1) || (byte == '\n'))
        {
            break;
        }
        if (count < ECU_BATCH_LINE_CAPACITY)
        {
            line[count] = byte;
            ++count;
        }
        else
        {
            overflow = 1;
        }
    }
    if (received < 0)
    {
        Ecu_TargetAbortNative(E_OS_STATE);
    }
    if ((received == 0) && (count == 0u) && (overflow == 0))
    {
        return 0;
    }
    if ((count != 0u) && (line[count - 1u] == '\r'))
    {
        --count;
    }
    *length = (overflow != 0) ? (ECU_BATCH_LINE_CAPACITY + 1u) : count;
    return 1;
}

static Os_HostThreadResultType host_batch_control(void *argument)
{
    static Ecu_HostBatchType
             batch; /**< Native control only; HostBatchInitialize zeros before use. */
    uint64_t started = Os_HostMonotonicMs();
    char     line[ECU_BATCH_LINE_CAPACITY];
    size_t   length;
    (void)argument;
    while (Ecu_TargetState() != ECU_TARGET_READY)
    {
        if ((Os_HostMonotonicMs() - started) >= ECU_BATCH_WATCHDOG_MS)
        {
            Ecu_TargetAbortNative(E_OS_STATE);
        }
        Os_HostSleepMs(1u);
    }
    Ecu_HostBatchInitialize(&batch);
#if (ECU_LINIF_ENABLED == STD_ON)
    Ecu_HostBridgeSetLinSink(&write_lin_frame);
#endif
#if (ECU_CANSM_ENABLED == STD_ON) || (ECU_LINIF_ENABLED == STD_ON)
    const char readiness[] = "READY " ECU_BATCH_PROTOCOL_NM "\n";
#else
    const char readiness[] = "READY " ECU_BATCH_PROTOCOL "\n";
#endif
    if (Os_HostWriteBytes(0, readiness, sizeof(readiness) - 1u) == 0)
    {
        Ecu_TargetAbortNative(E_OS_STATE);
    }
    while (read_line(line, &length) != 0)
    {
        Ecu_BatchCommandType command;
        StatusType           status = Ecu_HostBatchParse(&batch, line, length, &command);
        if ((status == E_OK) && (command == ECU_BATCH_NEGOTIATE))
        {
            const char *confirmation = (batch.negotiated == ECU_BATCH_VERSION_3)
                ? "PROTOCOL_OK " ECU_BATCH_PROTOCOL_NM "\n"
                : "PROTOCOL_OK " ECU_BATCH_PROTOCOL "\n";
            if (Os_HostWriteBytes(0, confirmation, strlen(confirmation)) == 0)
            {
                Ecu_TargetAbortNative(E_OS_STATE);
            }
        }
        else if ((status == E_OK) && (command == ECU_BATCH_COMMIT))
        {
            /* E_OK: the receipt is written. Otherwise nothing ran. */
            status = Ecu_HostBatchExecute(&batch, &write_output, NULL);
        }
        else
        {
            /* BEGIN and RX only stage data. Errors are reported below. */
        }
        if (status != E_OK)
        {
            if (write_rejection(&batch, status) == 0)
            {
                Ecu_TargetAbortNative(E_OS_STATE);
            }
        }
    }
    if (Ecu_ComDrainRejections(TRUE) == 0)
    {
        Ecu_TargetAbortNative(E_OS_STATE);
    }
#if defined(FLS_HOST_STORE_TESTS) && (FLS_HOST_STORE_TESTS == STD_ON)
    if (getenv("AUTRA_TEST_NV_STORE_POWER_LOSS") != NULL)
    {
        ShutdownOS(E_OS_STATE);
    }
#endif
    ShutdownOS((batch.open == 0u) ? E_OK : E_OS_VALUE);
    return 0u;
}

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

int main(int argc, char *argv[])
{
    Os_HostHandleType thread;
    if (argc != 1)
    {
        if ((argc != 3) || (strcmp(argv[1], "--nv-store") != 0) || (argv[2][0] == '\0') ||
            (ECU_HOST_STORE_ENABLED == STD_OFF))
        {
            static const char usage[] =
                "usage: ecu_host_batch [--nv-store <dir>] (requires NvM/Fee or Dcm restart)\n";
            (void)Os_HostWriteBytes(1, usage, sizeof(usage) - 1u);
            return 2;
        }
        Fls_HostStoreDirectory(argv[2]);
    }
    if (Ecu_TargetPrepare() != E_OK)
    {
        return 97;
    }
    thread = Os_HostSpawnThread(&host_batch_control, NULL);
    if (thread == NULL)
    {
        return 96;
    }
    if (Os_HostClose(thread) == 0)
    {
        return 95;
    }
    StartOS(OSDEFAULTAPPMODE);
    return 94;
}
