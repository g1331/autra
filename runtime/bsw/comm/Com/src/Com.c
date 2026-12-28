/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Com.c
 *  @module    Com  (BSW / Communication)
 *  @brief     Immediate COM with real Rx group and PDU-level reception DM.
 *  @details   Com enters only its own COM_STATE area and calls PduR and its
 *             users outside it: a transmission is packed in the area and sent
 *             after leaving it; notifications are recorded in the area and
 *             published in order by one context at a time.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Com.h"
#include "Bsw_ProfileConfig.h"
#include "Com_Cfg.h"
#if (COM_EXTENDED == STD_ON)
#include "E2E.h"
#endif
#include "Com_Internal.h"
#include <float.h>
#include <stddef.h>
#include <string.h>
#include "SchM_Com.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Com.c -> SchM_Com.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Com.c -> SchM_Com.h: incompatible AUTOSAR release"
#endif

#if (COM_EXTENDED == STD_ON)
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "Com.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "Com.c -> E2E.h: incompatible AUTOSAR release"
#endif
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define COM_BITS_PER_BYTE       8u
#define COM_UINT32_BITS         32u
#define COM_BYTE_LAST_BIT       7u
#define COM_UINT32_MAX          0xffffffffu
#define COM_STORAGE_SIZE(bytes) (((bytes) > 0u) ? (bytes) : 1u)

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef uint8 Com_FloatRepresentationType
    [((sizeof(float32) == sizeof(uint32)) && (FLT_RADIX == 2) && (FLT_MANT_DIG == 24) && (FLT_MAX_EXP == 128))
         ? 1
         : -1]; /**< The platform maps float32 to binary32. */

/** Snapshot ring for a queued Rx signal or for the first member of a group. */
typedef struct
{
    uint32  offset; /**< First byte in the concatenated snapshot storage. */
    uint16  width;  /**< Bytes per sample, including all group members if grouped. */
    uint16  head;   /**< Oldest sample slot, in [0, configured depth). */
    uint16  count;  /**< Unpublished sample count, at most the configured depth. */
    boolean lost;   /**< Full ring discarded a sample since the last delivery. */
} Com_SnapshotRingType;

/** Fixed-size frames in one PDU's deferred reception ring. */
typedef struct
{
    uint32 offset; /**< First byte of this ring's storage, including length bytes. */
    uint16 head;   /**< Index of the oldest retained frame. */
    uint16 count;  /**< The number of pending frames, at most the configured depth. */
} Com_DeferredRingType;

#if (COM_EXTENDED == STD_ON)
/** State of one I-PDU, reset on Init/DeInit. */
typedef struct
{
    uint32        deadline;  /**< Tx ticks remaining, zero when inactive. */
    boolean       monitored; /**< First deadline has already been used since start. */
    boolean       retry;     /**< Synchronous refusal only, independent of the selected mode. */
    uint32        cycle;     /**< Calls to the next cyclic deadline. */
    uint32        delay;     /**< Remaining MDT, including across mode changes. */
    uint32        repeat;    /**< Calls to the next repeated request. */
    uint16        remaining; /**< Successful confirmations still required. */
    boolean       event;     /**< New direct request supersedes previous repetitions. */
    boolean       cyclic;    /**< Cyclic deadline delayed by MDT. */
    boolean       manual;    /**< Explicit request remains valid in NONE. */
    boolean       busy;      /**< A callout owns the outgoing snapshot. */
    uint8         counter;   /**< Next Tx or last accepted Rx wire counter. */
    boolean       seen;      /**< P01 and P02 have a valid reference. */
    Com_CheckType check;     /**< Last Rx result, including rejected frames. */
} Com_ScheduleType;

/** Callout and protection settings copied before leaving COM_STATE. */
typedef struct
{
    uint32             generation; /**< Detect a reset while the hook runs. */
    Com_TxCalloutType  hook;       /**< Optional veto. */
    boolean            protect;    /**< The remaining fields are valid only when set. */
    Com_ProtectionType format;     /**< Copied wire layout. */
    uint8              ids[16];    /**< Private copy of the P02 identifier list. */
    uint8              counter;    /**< Private protection state. */
} Com_SendContextType;
#endif

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
static Com_ScheduleType schedules[COM_PDU_CAPACITY] COM_SEC_VAR_CLEARED; /**< Per-PDU timers. */
static uint32           com_generation COM_SEC_VAR_CLEARED;              /**< Invalidate snapshots on reset. */
#define COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
/* COM_STATE protects every object below. Init and DeInit reset all flags and arrays except
 * publishing, which is cleared only by the context returning from its callback. Init then copies
 * the configured signal initial values. */
static const Com_ConfigType *com_configuration COM_SEC_VAR_CLEARED; /**< Published configuration; DeInit clears. */
/** Signal codes extended to storage width; Init reloads. */
static uint32 signal_values[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED;
/** Deferred input belongs to COM from indication until Rx main processing. */
static uint8 deferred_storage[COM_STORAGE_SIZE(COM_DEFERRED_CAPACITY)] COM_SEC_VAR_CLEARED;
/** Per-PDU positions in deferred storage; Init resets selected rings. */
static Com_DeferredRingType deferred_rings[(COM_DEFERRED_CAPACITY != 0u) ? COM_PDU_CAPACITY : 1u] COM_SEC_VAR_CLEARED;
/** Pending receive data protected by COM_STATE and cleared logically on Init. */
static uint8 snapshot_storage[COM_STORAGE_SIZE(COM_SNAPSHOT_CAPACITY)] COM_SEC_VAR_CLEARED;
/** Per-signal positions in the queued snapshot storage; Init resets selected rows. */
static Com_SnapshotRingType snapshot_rings[(COM_SNAPSHOT_CAPACITY != 0u) ? COM_SIGNAL_CAPACITY : 1u]
    COM_SEC_VAR_CLEARED;
/** Copied out of its ring before calling RTE. The callback may reenter COM. */
static uint8   snapshot_delivery[COM_STORAGE_SIZE(COM_SNAPSHOT_VALUE_CAPACITY)] COM_SEC_VAR_CLEARED;
static uint16  snapshot_row COM_SEC_VAR_CLEARED;  /**< Invalidated on Init or callback return. */
static boolean snapshot_lost COM_SEC_VAR_CLEARED; /**< Loss delivered with snapshot_row. */
/** Concatenated UINT8_N values, sized by the generated configuration. */
static uint8 array_values[COM_STORAGE_SIZE(COM_ARRAY_CAPACITY)] COM_SEC_VAR_CLEARED;
/** Index of the first byte for each array signal; Init computes the layout. */
static uint32 array_offsets[(COM_ARRAY_CAPACITY != 0u) ? COM_SIGNAL_CAPACITY : 1u] COM_SEC_VAR_CLEARED;

/* Group shadows are separate objects only in profiles that can access them. */
#define COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
#if (COM_GROUP_CAPACITY != 0u)
#define COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
/** Group member values staged independently of the I-PDU. Init reloads from configuration. */
static uint32 shadow_values[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED;
/** Group array members share the main signal offset table. Init reloads their initial bytes. */
static uint8 shadow_arrays[COM_STORAGE_SIZE(COM_ARRAY_CAPACITY)] COM_SEC_VAR_CLEARED;
#define COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
#define COM_SCALAR_SHADOW shadow_values
#define COM_ARRAY_SHADOW  shadow_arrays
#else
#define COM_SCALAR_SHADOW signal_values
#define COM_ARRAY_SHADOW  array_values
#endif
#if (COM_RX_DM == STD_ON)
#define COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
static uint32 com_ticks[COM_PDU_CAPACITY] COM_SEC_VAR_CLEARED; /**< Rx periods left; reset on group start. */
/** Reloaded in this Rx tick; reset on group start. */
static boolean com_rx_reloaded[COM_PDU_CAPACITY] COM_SEC_VAR_CLEARED;
#define COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"
/* Notifications owed per Rx signal: every reception is acknowledged (SWS_Com_00883), repeated
 * timeouts coalesce, and the event recorded last is also delivered last, so a stale timeout
 * never follows a fresh reception. */
/** Pending Rx notifications; Init resets. */
static uint32 receptions_owed[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED;
/** Pending timeout notification; Init resets. */
static boolean timeout_owed[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED;
/** Timeout follows receptions; Init resets. */
static boolean timeout_last[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED;
static boolean signal_receives[COM_SIGNAL_CAPACITY] COM_SEC_VAR_CLEARED; /**< Rx direction; Init sets. */
static boolean transmit_stopped COM_SEC_VAR_CLEARED;                     /**< Optional Tx group, active at startup. */
static boolean receive_started COM_SEC_VAR_CLEARED;                      /**< Rx group is started; Init resets. */
/* Tx mode FALSE selects the absent ComTxModeFalse, i.e. NONE (ECUC_Com_00496); Init
 * evaluates the TMS of the filterless PDUs to TRUE again (SWS_Com_00677, 00877). */
/** Tx mode NONE instead of the selected mode; Init resets. */
static boolean tx_mode_false[COM_PDU_CAPACITY] COM_SEC_VAR_CLEARED;
/* Reception DM of the Rx group; independent of start and stop (SWS_Com_00772). */
static boolean monitoring COM_SEC_VAR_CLEARED;            /**< Rx deadline monitoring enabled; Init resets. */
static boolean reception_before_main COM_SEC_VAR_CLEARED; /**< Receive precedes this main tick; Init resets. */
/* A context is delivering a notification; never reset, so it outlives a reinitialization. */
/* cppcheck-suppress misra-c2012-8.9 ; MR12 RULE 8.9 VIOLATION: Explicit VAR mapping requires
 * file-static scope under SWS_MemMap_00023. */
static boolean publishing COM_SEC_VAR_CLEARED; /**< Callback in flight; Init preserves. */
#define COM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Com_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Com.c -> Com_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Com.c -> Com_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00685, 00777: stop pending requests, timers and retries. */
static COM_SEC_CODE void
Com_StopTx(void)
{
    ++com_generation;
    for (uint16 i = 0u; i < com_configuration->pdu_count; ++i)
    {
        if (!com_configuration->pdus[i].receive)
        {
            schedules[i] = (Com_ScheduleType){.counter = schedules[i].counter};
        }
    }
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static inline COM_SEC_CODE void
Com_StopTx(void)
{
    /* No scheduled requests in the compact periodic profile. */
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE void
Com_UpdateTxGroup(Com_IpduGroupIdType id, boolean stopped)
{
    if ((com_configuration != NULL_PTR) && (id == 1u))
    {
        if (stopped && !transmit_stopped)
        {
            Com_StopTx();
        }
        transmit_stopped = stopped;
    }
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE void
Com_UpdateTxGroup(Com_IpduGroupIdType id, boolean stopped)
{
    (void)id;
    (void)stopped;
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* The helpers below run inside COM_STATE with an initialized configuration. */
static COM_SEC_CODE uint16
Com_FindPdu(PduIdType id, boolean receive)
{
    uint16 index = 0u;
    while ((index < com_configuration->pdu_count) &&
           ((com_configuration->pdus[index].pdu != id) || (com_configuration->pdus[index].receive != receive)))
    {
        ++index;
    }
    return index;
}

static COM_SEC_CODE uint16
Com_FindSignal(Com_SignalIdType id)
{
    uint16 index = 0u;
    while ((index < com_configuration->signal_count) && (com_configuration->signals[index].signal_id != id))
    {
        ++index;
    }
    return index;
}

static COM_SEC_CODE const Com_SignalGroupConfigType *
Com_GroupOf(const Com_ConfigType *config, uint16 row)
{
    uint16                           index;
    const Com_SignalGroupConfigType *result = NULL_PTR;
    for (index = 0u; (index < config->group_count) && (result == NULL_PTR); ++index)
    {
        const Com_SignalGroupConfigType *group = &config->groups[index];
        if ((row >= group->first_signal) && ((row - group->first_signal) < group->signal_count))
        {
            result = group;
        }
    }
    return result;
}

static COM_SEC_CODE const Com_SignalGroupConfigType *
Com_FindGroup(Com_SignalGroupIdType id)
{
    uint16                           index;
    const Com_SignalGroupConfigType *result = NULL_PTR;
    for (index = 0u; (index < com_configuration->group_count) && (result == NULL_PTR); ++index)
    {
        const Com_SignalGroupConfigType *group = &com_configuration->groups[index];
        if (group->id == id)
        {
            result = group;
        }
    }
    return result;
}

static COM_SEC_CODE boolean
Com_Notifies(const Com_ConfigType *config, uint16 row)
{
    const Com_SignalGroupConfigType *group = Com_GroupOf(config, row);
    return (group == NULL_PTR) || (row == group->first_signal);
}

static COM_SEC_CODE void
Com_CopyShadow(uint16 row, boolean to_shadow)
{
    if (COM_GROUP_CAPACITY != 0u)
    {
        if ((COM_ARRAY_CAPACITY != 0u) && (com_configuration->signals[row].type == COM_UINT8_N))
        {
            uint8 *const live   = &array_values[array_offsets[row]];
            uint8 *const shadow = &COM_ARRAY_SHADOW[array_offsets[row]];
            const uint16 length = com_configuration->signals[row].bit_length / COM_BITS_PER_BYTE;
            (void)memcpy((to_shadow ? shadow : live), (to_shadow ? live : shadow), length);
        }
        else if (to_shadow)
        {
            COM_SCALAR_SHADOW[row] = signal_values[row];
        }
        else
        {
            signal_values[row] = COM_SCALAR_SHADOW[row];
        }
    }
}

static COM_SEC_CODE uint32 *
Com_ScalarBuffer(uint16 row)
{
    const boolean grouped = (COM_GROUP_CAPACITY != 0u) && (Com_GroupOf(com_configuration, row) != NULL_PTR);
    return grouped ? &COM_SCALAR_SHADOW[row] : &signal_values[row];
}

static COM_SEC_CODE uint8 *
Com_ArrayBuffer(uint16 row)
{
    const boolean grouped = (COM_GROUP_CAPACITY != 0u) && (Com_GroupOf(com_configuration, row) != NULL_PTR);
    const uint32  offset  = array_offsets[row];
    return grouped ? &COM_ARRAY_SHADOW[offset] : &array_values[offset];
}

static COM_SEC_CODE uint32
Com_Mask(uint16 width)
{
    const uint32 mask     = COM_UINT32_MAX;
    const uint16 distance = COM_UINT32_BITS - width;
    const uint16 shift    = distance % COM_UINT32_BITS;
    return mask >> shift;
}

static COM_SEC_CODE boolean
Com_IsSigned(Com_IntegerType type)
{
    return ((type == COM_SINT8) || (type == COM_SINT16) || (type == COM_SINT32));
}

static COM_SEC_CODE uint32
Com_Extend(const Com_SignalConfigType *signal, uint32 raw)
{
    const uint32 mask     = Com_Mask(signal->bit_length);
    uint32       extended = raw;
    if ((Com_IsSigned(signal->type) == TRUE) && (raw > (mask >> 1u)))
    {
        extended |= ~mask;
    }
    return extended;
}

static COM_SEC_CODE uint16
Com_Bit(const Com_SignalConfigType *signal, uint16 ordinal)
{
    uint16 bit = signal->start_bit;
    if (signal->big_endian)
    {
        bit ^= COM_BYTE_LAST_BIT;
        bit += ordinal;
        bit ^= COM_BYTE_LAST_BIT;
    }
    else
    {
        bit += ordinal;
    }
    return bit;
}

static COM_SEC_CODE uint16
Com_Shift(const Com_SignalConfigType *signal, uint16 ordinal)
{
    uint16 shift = ordinal;
    if (signal->big_endian)
    {
        shift = signal->bit_length;
        --shift;
        shift -= ordinal;
    }
    return shift;
}

static COM_SEC_CODE void
Com_Pack(uint16 index, uint8 *bytes)
{
    const Com_PduConfigType *pdu = &com_configuration->pdus[index];
    const uint16             end = pdu->first_signal + pdu->signal_count;
    uint16                   row;
    uint8                    byte;
    for (byte = 0u; byte < pdu->length; ++byte)
    {
        bytes[byte] = pdu->unused_byte;
    }
    for (row = pdu->first_signal; row < end; ++row)
    {
        const Com_SignalConfigType *signal = &com_configuration->signals[row];
        uint16                      ordinal;
        if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
        {
            (void)memcpy(
                &bytes[signal->start_bit / COM_BITS_PER_BYTE],
                &array_values[array_offsets[row]],
                signal->bit_length / COM_BITS_PER_BYTE);
            continue;
        }
        for (ordinal = 0u; ordinal < signal->bit_length; ++ordinal)
        {
            const uint16 bit      = Com_Bit(signal, ordinal);
            const uint16 shift    = Com_Shift(signal, ordinal);
            const uint16 offset   = bit / COM_BITS_PER_BYTE;
            const uint8  mask     = (uint8)(1u << (bit % COM_BITS_PER_BYTE));
            const uint8  cleared  = (uint8)~mask;
            bytes[offset]        &= cleared;
            if (((signal_values[row] >> shift) & 1u) != 0u)
            {
                bytes[offset] |= mask;
            }
        }
    }
}

static COM_SEC_CODE boolean
Com_Decode(uint16 row, const PduInfoType *info)
{
    const Com_SignalConfigType *signal   = &com_configuration->signals[row];
    const uint16                last     = Com_Bit(signal, signal->bit_length - 1u);
    const boolean               complete = (last / COM_BITS_PER_BYTE) < info->SduLength;
    /* SWS_Com_00574: update and notify only when all bits were received. */
    if (complete)
    {
        if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
        {
            const uint16 offset = signal->start_bit / COM_BITS_PER_BYTE;
            const uint16 length = signal->bit_length / COM_BITS_PER_BYTE;
            (void)memcpy(&array_values[array_offsets[row]], &info->SduDataPtr[offset], length);
        }
        else
        {
            uint32 raw = 0u;
            uint16 ordinal;
            for (ordinal = 0u; ordinal < signal->bit_length; ++ordinal)
            {
                const uint16 bit          = Com_Bit(signal, ordinal);
                const uint16 offset       = bit / COM_BITS_PER_BYTE;
                const uint32 byte         = (uint32)info->SduDataPtr[offset];
                const uint16 bit_in_byte  = bit % COM_BITS_PER_BYTE;
                const uint32 shifted      = byte >> bit_in_byte;
                const uint32 value        = shifted & 1u;
                raw                      |= value << Com_Shift(signal, ordinal);
            }
            signal_values[row] = Com_Extend(signal, raw);
        }
    }
    return complete;
}

static COM_SEC_CODE uint16
Com_SnapshotWidth(const Com_SignalConfigType *signal)
{
    return (signal->type == COM_UINT8_N) ? (signal->bit_length / COM_BITS_PER_BYTE) : (uint16)sizeof(uint32);
}

static COM_SEC_CODE uint16
Com_SnapshotEnd(const Com_ConfigType *config, uint16 row)
{
    const Com_SignalGroupConfigType *group = Com_GroupOf(config, row);
    return (group != NULL_PTR) ? (group->first_signal + group->signal_count) : (row + 1u);
}

static COM_SEC_CODE boolean
Com_EnqueueSnapshot(uint16 row, uint16 depth)
{
    boolean stored = FALSE;
    if (COM_SNAPSHOT_CAPACITY != 0u)
    {
        Com_SnapshotRingType *const ring = &snapshot_rings[row];
        stored                           = ring->count < depth;
        if (stored)
        {
            const uint16 end    = Com_SnapshotEnd(com_configuration, row);
            const uint32 slot   = ((uint32)ring->head + (uint32)ring->count) % (uint32)depth;
            uint32       offset = ring->offset + (slot * (uint32)ring->width);
            uint16       member;
            for (member = row; member < end; ++member)
            {
                const Com_SignalConfigType *signal = &com_configuration->signals[member];
                const uint16                width  = Com_SnapshotWidth(signal);
                if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
                {
                    (void)memcpy(&snapshot_storage[offset], &array_values[array_offsets[member]], width);
                }
                else
                {
                    (void)memcpy((void *)&snapshot_storage[offset], (const void *)&signal_values[member], width);
                }
                offset += width;
            }
            ++ring->count;
        }
        else
        {
            ring->lost = TRUE;
        }
    }
    return stored;
}

static COM_SEC_CODE void
Com_TakeSnapshot(uint16 row)
{
    Com_SnapshotRingType *const ring   = &snapshot_rings[row];
    const uint16                depth  = com_configuration->signals[row].notification_depth;
    const uint32                offset = ring->offset + ((uint32)ring->head * (uint32)ring->width);
    (void)memcpy(snapshot_delivery, &snapshot_storage[offset], ring->width);
    snapshot_row  = row;
    snapshot_lost = ring->lost;
    ring->lost    = FALSE;
    --ring->count;
    ++ring->head;
    if (ring->head == depth)
    {
        ring->head = 0u;
    }
}

static COM_SEC_CODE uint32
Com_SnapshotCode(uint16 offset)
{
    uint32 raw = 0u;
    if ((sizeof(snapshot_delivery) >= sizeof(raw)) && (((size_t)offset + sizeof(raw)) <= sizeof(snapshot_delivery)))
    {
        (void)memcpy((void *)&raw, (const void *)&snapshot_delivery[offset], sizeof(raw));
    }
    return raw;
}

static COM_SEC_CODE void
Com_RecordReception(uint16 row)
{
    boolean stored = TRUE;
    if (COM_SNAPSHOT_CAPACITY != 0u)
    {
        const uint16 depth = com_configuration->signals[row].notification_depth;
        if (depth != 0u)
        {
            stored = Com_EnqueueSnapshot(row, depth);
        }
    }
    if (stored && (receptions_owed[row] != COM_UINT32_MAX))
    {
        ++receptions_owed[row];
    }
    timeout_last[row] = FALSE;
}

static COM_SEC_CODE boolean
Com_RowsComplete(uint16 first, uint16 end, PduLengthType length)
{
    uint16  row;
    boolean complete = TRUE;
    for (row = first; (row < end) && complete; ++row)
    {
        const Com_SignalConfigType *signal = &com_configuration->signals[row];
        const uint16                last   = Com_Bit(signal, signal->bit_length - 1u);
        complete                           = (last / COM_BITS_PER_BYTE) < length;
    }
    return complete;
}

static COM_SEC_CODE void
Com_UnpackGroup(const Com_SignalGroupConfigType *group, const PduInfoType *info)
{
    const uint16 end = group->first_signal + group->signal_count;
    if (Com_RowsComplete(group->first_signal, end, info->SduLength))
    {
        uint16 row;
        for (row = group->first_signal; row < end; ++row)
        {
            /* The preceding pass checks the entire group before committing any member. */
            (void)Com_Decode(row, info);
        }
        Com_RecordReception(group->first_signal);
    }
}

static COM_SEC_CODE void
Com_Unpack(const Com_PduConfigType *pdu, const PduInfoType *info)
{
    const uint16 end = pdu->first_signal + pdu->signal_count;
    uint16       row;
    for (row = pdu->first_signal; row < end; ++row)
    {
        const Com_SignalGroupConfigType *group =
            (COM_GROUP_CAPACITY != 0u) ? Com_GroupOf(com_configuration, row) : NULL_PTR;
        if (group != NULL_PTR)
        {
            if (row == group->first_signal)
            {
                Com_UnpackGroup(group, info);
            }
            continue;
        }
        if (Com_Decode(row, info))
        {
            Com_RecordReception(row);
        }
    }
}

static COM_SEC_CODE void
Com_Defer(uint16 index, const Com_PduConfigType *pdu, const PduInfoType *info)
{
    if (COM_DEFERRED_CAPACITY != 0u)
    {
        Com_DeferredRingType *const ring  = &deferred_rings[index];
        const uint16                depth = pdu->deferred_depth;
        if (ring->count == depth)
        {
            if (COM_SNAPSHOT_CAPACITY != 0u)
            {
                const uint16 end = pdu->first_signal + pdu->signal_count;
                uint16       row;
                for (row = pdu->first_signal; row < end; ++row)
                {
                    if (com_configuration->signals[row].notification_depth != 0u)
                    {
                        const uint16 last = Com_SnapshotEnd(com_configuration, row);
                        if (Com_RowsComplete(row, last, info->SduLength))
                        {
                            snapshot_rings[row].lost = TRUE;
                        }
                    }
                }
            }
        }
        else
        {
            const uint32 slot        = ((uint32)ring->head + (uint32)ring->count) % (uint32)depth;
            const uint32 offset      = ring->offset + (slot * ((uint32)pdu->length + 1u));
            const uint8  length      = (info->SduLength < pdu->length) ? (uint8)info->SduLength : pdu->length;
            deferred_storage[offset] = length;
            if (length != 0u)
            {
                (void)memcpy(&deferred_storage[offset + 1u], info->SduDataPtr, length);
            }
            ++ring->count;
        }
    }
}

static COM_SEC_CODE void
Com_ProcessDeferred(void)
{
    if (COM_DEFERRED_CAPACITY != 0u)
    {
        uint16 index;
        for (index = 0u; index < com_configuration->pdu_count; ++index)
        {
            const Com_PduConfigType    *pdu  = &com_configuration->pdus[index];
            Com_DeferredRingType *const ring = &deferred_rings[index];
            while (ring->count != 0u)
            {
                const uint32      offset = ring->offset + ((uint32)ring->head * ((uint32)pdu->length + 1u));
                const PduInfoType info   = {&deferred_storage[offset + 1u], NULL_PTR, deferred_storage[offset]};
                Com_Unpack(pdu, &info);
                --ring->count;
                ++ring->head;
                if (ring->head == pdu->deferred_depth)
                {
                    ring->head = 0u;
                }
            }
        }
    }
}

static COM_SEC_CODE sint32
Com_Signed(uint32 raw)
{
    const uint32 mask = COM_UINT32_MAX;
    sint32       value;
    if (raw > (mask >> 1u))
    {
        /* Invert within the network width before converting to a signed type. */
        const uint32 distance = mask - raw;
        value                 = -(sint32)distance - 1;
    }
    else
    {
        value = (sint32)raw;
    }
    return value;
}

static COM_SEC_CODE uint32
Com_BooleanCode(const void *data)
{
    /* Read the object representation so noncanonical inputs normalize safely. */
    uint8  bytes[sizeof(boolean)];
    size_t index;
    uint32 raw = 0u;
    (void)memcpy((void *)bytes, data, sizeof(bytes));
    for (index = 0u; (index < sizeof(bytes)) && (raw == 0u); ++index)
    {
        if (bytes[index] != 0u)
        {
            raw = 1u;
        }
    }
    return raw;
}

static COM_SEC_CODE boolean
Com_LoadSignal(const Com_SignalConfigType *signal, const void *data, uint32 *raw)
{
    sint32       signed_value   = 0;
    uint32       unsigned_value = 0u;
    const uint32 mask           = Com_Mask(signal->bit_length);
    boolean      valid;
    switch (signal->type)
    {
        case COM_UINT8:
        {
            uint8 value;
            (void)memcpy((void *)&value, data, sizeof(value));
            unsigned_value = value;
            break;
        }
        case COM_UINT16:
        {
            uint16 value;
            (void)memcpy((void *)&value, data, sizeof(value));
            unsigned_value = value;
            break;
        }
        case COM_UINT32:
        case COM_FLOAT32:
            (void)memcpy((void *)&unsigned_value, data, sizeof(unsigned_value));
            break;
        case COM_BOOLEAN:
            unsigned_value = Com_BooleanCode(data);
            break;
        case COM_SINT8:
        {
            sint8 value;
            (void)memcpy((void *)&value, data, sizeof(value));
            signed_value = (sint32)value;
            break;
        }
        case COM_SINT16:
        {
            sint16 value;
            (void)memcpy((void *)&value, data, sizeof(value));
            signed_value = value;
            break;
        }
        default: /* COM_SINT32, validated during Init. */
            (void)memcpy((void *)&signed_value, data, sizeof(signed_value));
            break;
    }
    if (Com_IsSigned(signal->type) == TRUE)
    {
        const uint32 positive  = mask >> 1u;
        const sint32 maximum   = (sint32)positive;
        valid                  = (signed_value >= (-maximum - 1)) && (signed_value <= maximum);
        const uint32 converted = (uint32)signed_value;
        unsigned_value         = converted;
    }
    else
    {
        valid = (unsigned_value <= mask);
    }
    if (valid)
    {
        *raw = unsigned_value;
    }
    return valid;
}

static COM_SEC_CODE void
Com_StoreSignal(const Com_SignalConfigType *signal, uint32 raw, void *data)
{
    switch (signal->type)
    {
        case COM_UINT8:
        {
            const uint8 value = (uint8)raw;
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
        case COM_UINT16:
        {
            const uint16 value = (uint16)raw;
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
        case COM_UINT32:
        case COM_FLOAT32:
            (void)memcpy(data, (const void *)&raw, sizeof(raw));
            break;
        case COM_BOOLEAN:
        {
            const boolean value = raw != 0u;
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
        case COM_SINT8:
        {
            const sint32 extended = Com_Signed(raw);
            const sint8  value    = (sint8)extended;
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
        case COM_SINT16:
        {
            const sint32 extended = Com_Signed(raw);
            const sint16 value    = (sint16)extended;
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
        default:
        { /* COM_SINT32, validated during Init. */
            const sint32 value = Com_Signed(raw);
            (void)memcpy(data, (const void *)&value, sizeof(value));
            break;
        }
    }
}

static COM_SEC_CODE void
Com_InitializeSignal(uint16 row)
{
    const Com_SignalConfigType *signal = &com_configuration->signals[row];
    if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
    {
        uint8 *const destination = &array_values[array_offsets[row]];
        const uint16 length      = signal->bit_length / COM_BITS_PER_BYTE;
        if (signal->array_initial != NULL_PTR)
        {
            (void)memcpy(destination, signal->array_initial, length);
        }
        else
        {
            (void)memset(destination, 0, length);
        }
    }
    else
    {
        signal_values[row] = Com_Extend(signal, signal->initial_value);
    }
    if ((COM_GROUP_CAPACITY != 0u) && (Com_GroupOf(com_configuration, row) != NULL_PTR))
    {
        Com_CopyShadow(row, TRUE);
    }
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_RX_DM == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00291: signals without update bits share the smallest nonzero PDU deadline. */
static COM_SEC_CODE uint32
Com_PduTimeout(const Com_PduConfigType *pdu)
{
    const uint16 end = pdu->first_signal + pdu->signal_count;
    uint16       row;
    uint32       minimum = 0u;
    for (row = pdu->first_signal; row < end; ++row)
    {
        const uint32 timeout = com_configuration->signals[row].timeout_ticks;
        if ((timeout != 0u) && ((minimum == 0u) || (timeout < minimum)))
        {
            minimum = timeout;
        }
    }
    return minimum;
}

static COM_SEC_CODE void
Com_ReloadDeadline(uint16 index)
{
    com_ticks[index]       = Com_PduTimeout(&com_configuration->pdus[index]);
    com_rx_reloaded[index] = reception_before_main;
}

static COM_SEC_CODE void
Com_CheckDeadlines(void)
{
    if ((com_configuration != NULL_PTR) && (receive_started == TRUE) && (monitoring == TRUE))
    {
        uint16 index;
        for (index = 0u; index < com_configuration->pdu_count; ++index)
        {
            const Com_PduConfigType *pdu = &com_configuration->pdus[index];
            if ((pdu->receive) && (com_ticks[index] != 0u))
            {
                if (com_rx_reloaded[index] == FALSE)
                {
                    --com_ticks[index];
                    if (com_ticks[index] == 0u)
                    {
                        const uint16 end = pdu->first_signal + pdu->signal_count;
                        uint16       row;
                        /* Restarted on expiry (SWS_Com_00889). */
                        com_ticks[index] = Com_PduTimeout(pdu);
                        for (row = pdu->first_signal; row < end; ++row)
                        {
                            if (com_configuration->signals[row].timeout_ticks != 0u)
                            {
                                timeout_owed[row] = TRUE;
                                timeout_last[row] = TRUE;
                            }
                        }
                    }
                }
                com_rx_reloaded[index] = FALSE;
            }
        }
    }
    reception_before_main = FALSE;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_FIRST_TIMEOUT == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE void
Com_StartDeadline(uint16 index)
{
    com_ticks[index]       = (receive_started && monitoring) ? com_configuration->pdus[index].first_ticks : 0u;
    com_rx_reloaded[index] = FALSE;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00716: zero never inherits the periodic deadline. */
static COM_SEC_CODE void
Com_StartDeadline(uint16 index)
{
    com_ticks[index]       = 0u;
    com_rx_reloaded[index] = FALSE;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE inline void
Com_StartDeadline(uint16 index)
{
    (void)index;
}
static COM_SEC_CODE inline void
Com_ReloadDeadline(uint16 index)
{
    (void)index;
}
static COM_SEC_CODE inline void
Com_CheckDeadlines(void)
{
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE void
Com_RestartRx(boolean initialize)
{
    uint16 index;
    for (index = 0u; index < com_configuration->pdu_count; ++index)
    {
        const Com_PduConfigType *pdu = &com_configuration->pdus[index];
        if (pdu->receive)
        {
            if (initialize == TRUE)
            {
                const uint16 end = pdu->first_signal + pdu->signal_count;
                uint16       row;
                for (row = pdu->first_signal; row < end; ++row)
                {
                    Com_InitializeSignal(row);
                }
            }
            Com_StartDeadline(index);
        }
    }
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE void
Com_ResetSchedule(void)
{
    ++com_generation;
    (void)memset(schedules, 0, sizeof(schedules));
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE inline void
Com_ResetSchedule(void)
{
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE void
Com_Reset(void)
{
    uint16 index;
    Com_ResetSchedule();
    com_configuration     = NULL_PTR;
    transmit_stopped      = FALSE;
    receive_started       = FALSE;
    monitoring            = FALSE;
    reception_before_main = FALSE;
    snapshot_row          = COM_SIGNAL_CAPACITY;
    snapshot_lost         = FALSE;
    for (index = 0u; index < COM_SIGNAL_CAPACITY; ++index)
    {
        signal_values[index]   = 0u;
        receptions_owed[index] = 0u;
        timeout_owed[index]    = FALSE;
        timeout_last[index]    = FALSE;
        signal_receives[index] = FALSE;
    }
    for (index = 0u; index < COM_PDU_CAPACITY; ++index)
    {
        tx_mode_false[index] = FALSE;
        if (COM_DEFERRED_CAPACITY != 0u)
        {
            deferred_rings[index].count = 0u;
            deferred_rings[index].head  = 0u;
        }
    }
}

/* Takes the next owed notification: its Rx signal index, or signal_count when nothing is owed. */
static COM_SEC_CODE uint16
Com_TakeOwed(boolean *timeout)
{
    uint16 index = 0u;
    uint16 taken = com_configuration->signal_count;
    while ((taken == com_configuration->signal_count) && (index < com_configuration->signal_count))
    {
        if ((timeout_owed[index] == TRUE) && ((timeout_last[index] == FALSE) || (receptions_owed[index] == 0u)))
        {
            timeout_owed[index] = FALSE;
            *timeout            = TRUE;
            taken               = index;
        }
        else if (receptions_owed[index] != 0u)
        {
            --receptions_owed[index];
            *timeout = FALSE;
            taken    = index;
        }
        else
        {
            ++index;
        }
    }
    return taken;
}

/* Single-flight ordered publication: a context that finds another one delivering
 * only records; the delivering context keeps going until nothing is owed. */
static COM_SEC_CODE void
Com_Publish(void)
{
    boolean more = TRUE;
    while (more == TRUE)
    {
        Com_NotificationType notify = NULL_PTR;
        CbkHandleIdType      handle = 0u;
        more                        = FALSE;
        SchM_Enter_Com_COM_STATE();
        if ((publishing == FALSE) && (com_configuration != NULL_PTR))
        {
            boolean      timeout = FALSE;
            const uint16 index   = Com_TakeOwed(&timeout);
            if (index < com_configuration->signal_count)
            {
                notify     = (timeout == TRUE) ? com_configuration->timeout_notification
                                               : com_configuration->receive_notification;
                handle     = com_configuration->signals[index].callback_handle;
                more       = TRUE;
                publishing = TRUE;
                if ((COM_SNAPSHOT_CAPACITY != 0u) && !timeout &&
                    (com_configuration->signals[index].notification_depth != 0u))
                {
                    Com_TakeSnapshot(index);
                }
            }
        }
        SchM_Exit_Com_COM_STATE();
        if (more == TRUE)
        {
            notify(handle);
            SchM_Enter_Com_COM_STATE();
            snapshot_row = COM_SIGNAL_CAPACITY;
            publishing   = FALSE;
            SchM_Exit_Com_COM_STATE();
        }
    }
}

static COM_SEC_CODE boolean
Com_ValidLayout(const Com_SignalConfigType *signal, uint16 bits)
{
    const uint16 width = signal->bit_length;
    boolean      valid = FALSE;
    if ((width > 0u) && (signal->start_bit < bits))
    {
        uint16 minimum = 1u;
        uint16 limit   = COM_UINT32_BITS;
        switch (signal->type)
        {
            case COM_UINT8:
            case COM_SINT8:
                limit = COM_BITS_PER_BYTE;
                break;
            case COM_UINT16:
            case COM_SINT16:
                limit = 2u * COM_BITS_PER_BYTE;
                break;
            case COM_BOOLEAN:
                limit = 1u;
                break;
            case COM_FLOAT32:
                minimum = COM_UINT32_BITS;
                break;
            case COM_UINT32:
            case COM_SINT32:
            case COM_UINT8_N:
                break;
            default:
                limit = 0u;
                break;
        }
        if (signal->type == COM_UINT8_N)
        {
            valid = !signal->big_endian && ((signal->start_bit % COM_BITS_PER_BYTE) == 0u) &&
                ((width % COM_BITS_PER_BYTE) == 0u) && (width <= (bits - signal->start_bit));
        }
        else
        {
            valid = (width >= minimum) && (width <= limit) && (Com_Bit(signal, width - 1u) < bits) &&
                (signal->initial_value <= Com_Mask(width)) && (signal->array_initial == NULL_PTR);
        }
    }
    return valid;
}

static COM_SEC_CODE Std_ReturnType
Com_ValidateSignals(const Com_ConfigType *config, uint16 pdu_index)
{
    Std_ReturnType           status = E_OK;
    const Com_PduConfigType *pdu    = &config->pdus[pdu_index];
    const uint16             end    = pdu->first_signal + pdu->signal_count;
    const uint16             bits   = (uint16)pdu->length * COM_BITS_PER_BYTE;
    uint16                   row;
    for (row = pdu->first_signal; row < end; ++row)
    {
        const Com_SignalConfigType *signal = &config->signals[row];
        uint16                      previous;
        if (!Com_ValidLayout(signal, bits) || (!pdu->receive && (signal->notification_depth != 0u)))
        {
            status = E_NOT_OK;
        }
        for (previous = 0u; previous < row; ++previous)
        {
            if (signal->signal_id == config->signals[previous].signal_id)
            {
                status = E_NOT_OK;
            }
        }
        if (pdu->receive && ((COM_GROUP_CAPACITY == 0u) || Com_Notifies(config, row)))
        {
            uint16 other;
            for (other = 0u; other <= pdu_index; ++other)
            {
                const Com_PduConfigType *candidate = &config->pdus[other];
                const uint16             candidate_end =
                    (other == pdu_index) ? row : (candidate->first_signal + candidate->signal_count);
                if (candidate->receive)
                {
                    for (previous = candidate->first_signal; previous < candidate_end; ++previous)
                    {
                        if ((signal->callback_handle == config->signals[previous].callback_handle) &&
                            ((COM_GROUP_CAPACITY == 0u) || Com_Notifies(config, previous)))
                        {
                            status = E_NOT_OK;
                        }
                    }
                }
            }
        }
    }
    return status;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_GROUP_CAPACITY != 0u)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE boolean
Com_ValidGroups(const Com_ConfigType *config)
{
    uint16  index;
    boolean valid =
        (config->group_count <= COM_GROUP_CAPACITY) && ((config->group_count == 0u) || (config->groups != NULL_PTR));
    for (index = 0u; (index < config->group_count) && valid; ++index)
    {
        const Com_SignalGroupConfigType *group = &config->groups[index];
        valid = (group->signal_count > 0u) && (group->first_signal < config->signal_count) &&
            (group->signal_count <= (config->signal_count - group->first_signal));
        if (valid)
        {
            const uint16 last = group->first_signal + group->signal_count - 1u;
            uint16       pdu_index;
            uint16       previous;
            valid = FALSE;
            for (pdu_index = 0u; (pdu_index < config->pdu_count) && !valid; ++pdu_index)
            {
                const Com_PduConfigType *pdu = &config->pdus[pdu_index];
                valid = (group->first_signal >= pdu->first_signal) && (last < (pdu->first_signal + pdu->signal_count));
            }
            for (previous = 0u; (previous < index) && valid; ++previous)
            {
                const Com_SignalGroupConfigType *other = &config->groups[previous];
                const boolean overlaps = (group->first_signal < (other->first_signal + other->signal_count)) &&
                    (other->first_signal <= last);
                valid = (group->id != other->id) && !overlaps;
            }
        }
    }
    return valid;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE boolean
Com_ValidGroups(const Com_ConfigType *config)
{
    return config->group_count == 0u;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif

#if (COM_SNAPSHOT_CAPACITY != 0u)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE boolean
Com_SnapshotLayout(const Com_ConfigType *config, boolean initialize)
{
    uint16  row;
    uint32  total = 0u;
    boolean valid = TRUE;
    for (row = 0u; (row < config->signal_count) && valid; ++row)
    {
        const uint16 depth = config->signals[row].notification_depth;
        if (depth != 0u)
        {
            uint32                           width = 0u;
            uint16                           member;
            const uint16                     end   = Com_SnapshotEnd(config, row);
            const Com_SignalGroupConfigType *group = Com_GroupOf(config, row);
            for (member = row; member < end; ++member)
            {
                width += Com_SnapshotWidth(&config->signals[member]);
            }
            valid = ((group == NULL_PTR) || (row == group->first_signal)) && (width != 0u) &&
                (width <= COM_SNAPSHOT_VALUE_CAPACITY) && (((COM_SNAPSHOT_CAPACITY - total) / width) >= depth);
            if (valid)
            {
                if (initialize)
                {
                    const Com_SnapshotRingType ring = {total, (uint16)width, 0u, 0u, FALSE};
                    snapshot_rings[row]             = ring;
                }
                total += width * (uint32)depth;
            }
        }
    }
    return valid;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE boolean
Com_SnapshotLayout(const Com_ConfigType *config, boolean initialize)
{
    uint16  row;
    boolean valid = TRUE;
    (void)initialize;
    for (row = 0u; (row < config->signal_count) && valid; ++row)
    {
        valid = config->signals[row].notification_depth == 0u;
    }
    return valid;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE boolean
Com_ValidPolicy(const Com_ConfigType *config, uint16 index)
{
    boolean valid = config->transfers == NULL_PTR;
    if (config->policies != NULL_PTR)
    {
        const Com_ProtectionType *format = config->policies[index].protection;
        valid                            = format == NULL_PTR;
        if (format != NULL_PTR)
        {
            const uint16 length = config->pdus[index].length;
            const uint16 offset = format->crc_byte;
            const uint16 byte   = format->counter_bit / 8u;
            if ((format->delta != 0u) && (offset < length) && (byte < length))
            {
                if (format->profile == COM_P05)
                {
                    valid = format->counter_bit == ((offset + 2u) * 8u);
                }
                else if (format->profile == COM_P02)
                {
                    valid = (format->ids != NULL_PTR) && (offset == 0u) && (format->counter_bit == 8u);
                }
                else
                {
                    valid = (format->profile == COM_P01) && ((format->counter_bit % 4u) == 0u) && (byte != offset);
                }
            }
        }
    }
    return valid;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE inline boolean
Com_ValidPolicy(const Com_ConfigType *config, uint16 index)
{
    (void)config;
    (void)index;
    return TRUE;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static COM_SEC_CODE Std_ReturnType
Com_ValidateConfig(const Com_ConfigType *config)
{
    Std_ReturnType status = E_NOT_OK;
    if ((config != NULL_PTR) && (config->pdus != NULL_PTR) && (config->signals != NULL_PTR) &&
        (config->pdu_count > 0u) && (config->pdu_count <= COM_PDU_CAPACITY) && (config->signal_count > 0u) &&
        (config->signal_count <= COM_SIGNAL_CAPACITY) && Com_ValidGroups(config))
    {
        uint16 next_signal = 0u;
        uint16 index;
        uint32 array_bytes    = 0u;
        uint32 deferred_bytes = 0u;
        status                = E_OK;
        for (index = 0u; (index < config->pdu_count) && (status == E_OK); ++index)
        {
            uint16                   previous;
            const Com_PduConfigType *pdu    = &config->pdus[index];
            const uint32             stride = (uint32)pdu->length + 1u;
            if ((pdu->length == 0u) || (pdu->length > COM_PAYLOAD_CAPACITY) || !Com_ValidPolicy(config, index) ||
                (pdu->first_signal != next_signal) || (pdu->signal_count == 0u) ||
                (pdu->signal_count > (config->signal_count - next_signal)) ||
                ((pdu->deferred_depth != 0u) &&
                 (!pdu->receive || (((COM_DEFERRED_CAPACITY - deferred_bytes) / stride) < pdu->deferred_depth))) ||
                (((pdu->receive) &&
                  ((config->receive_notification == NULL_PTR) || (config->timeout_notification == NULL_PTR))) ||
                 ((!pdu->receive) && ((config->transmit == NULL_PTR) || (config->tx_rejection == NULL_PTR)))))
            {
                status = E_NOT_OK;
            }
            else
            {
                status          = Com_ValidateSignals(config, index);
                next_signal    += pdu->signal_count;
                deferred_bytes += stride * (uint32)pdu->deferred_depth;
            }
            for (previous = 0u; previous < index; ++previous)
            {
                if ((pdu->receive == config->pdus[previous].receive) && (pdu->pdu == config->pdus[previous].pdu))
                {
                    status = E_NOT_OK;
                }
            }
        }
        if ((status != E_OK) || (next_signal != config->signal_count) || !Com_SnapshotLayout(config, FALSE))
        {
            status = E_NOT_OK;
        }
        for (index = 0u; index < config->signal_count; ++index)
        {
            if (config->signals[index].type == COM_UINT8_N)
            {
                array_bytes += config->signals[index].bit_length / COM_BITS_PER_BYTE;
            }
        }
        if (array_bytes > COM_ARRAY_CAPACITY)
        {
            status = E_NOT_OK;
        }
    }
    return status;
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00878, 00879, 00774: start once, even on an immediate refusal. */
static COM_SEC_CODE void
Com_StartTxDeadline(uint16 index)
{
    Com_ScheduleType         *state = &schedules[index];
    const Com_TxDeadlineType *dm    = com_configuration->policies[index].deadline;
    if (!tx_mode_false[index] && (dm != NULL_PTR) && (dm->timeout != 0u) && (state->deadline == 0u))
    {
        state->deadline  = (state->monitored || (dm->first == 0u)) ? dm->timeout : dm->first;
        state->monitored = TRUE;
    }
}

/* SWS_Com_00304, 00392, 00708, 00775. Detach the expired sequence before callbacks. */
static COM_SEC_CODE void
Com_TickTxDeadline(uint16 index)
{
    Com_TxDeadlineType expired = {0};
    PduIdType          id      = 0u;
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && !transmit_stopped && (index < com_configuration->pdu_count) &&
        (schedules[index].deadline != 0u))
    {
        Com_ScheduleType *state = &schedules[index];
        --state->deadline;
        if (state->deadline == 0u)
        {
            expired          = *com_configuration->policies[index].deadline;
            id               = com_configuration->pdus[index].pdu;
            state->retry     = FALSE;
            state->remaining = 0u;
            state->repeat    = 0u;
            state->delay     = 0u;
        }
    }
    SchM_Exit_Com_COM_STATE();
    if (expired.cancel != NULL_PTR)
    {
        /* SWS_Com_00708 specifies that cancellation status does not affect notification. */
        (void)expired.cancel(id);
    }
    if (expired.notify != NULL_PTR)
    {
        expired.notify(expired.handle);
    }
}

/** Event requests replace outstanding repetitions; cyclic phase is independent. */
static COM_SEC_CODE void
Com_Request(uint16 row)
{
    if ((com_configuration->transfers != NULL_PTR) && com_configuration->transfers[row].triggered)
    {
        uint16 index;
        for (index = 0u; index < com_configuration->pdu_count; ++index)
        {
            const Com_PduConfigType *pdu = &com_configuration->pdus[index];
            if ((row >= pdu->first_signal) && (row < (pdu->first_signal + pdu->signal_count)) &&
                !tx_mode_false[index] && com_configuration->policies[index].direct)
            {
                Com_ScheduleType *state = &schedules[index];
                /* SWS_Com_00739, SWS_Com_00878. Drop the superseded DIRECT N-times
                 * deadline. Com_Due starts its replacement only after MDT permits dispatch. */
                const Com_PolicyType *policy = &com_configuration->policies[index];
                if ((policy->count != 0u) && (policy->period == 0u) && !transmit_stopped)
                {
                    state->deadline = 0u;
                }
                state->event     = TRUE;
                state->remaining = 0u;
                state->repeat    = 0u;
                break;
            }
        }
    }
}

/* Called once per Tx main tick. An explicit send only observes the cooldown. */
static COM_SEC_CODE boolean
Com_Due(uint16 index, boolean explicit_send)
{
    Com_ScheduleType     *state  = &schedules[index];
    const Com_PolicyType *policy = &com_configuration->policies[index];
    if (explicit_send)
    {
        state->manual = TRUE;
    }
    else
    {
        if (state->delay != 0u)
        {
            --state->delay;
        }
        if (!tx_mode_false[index])
        {
            if (state->cycle != 0u)
            {
                --state->cycle;
            }
            if ((policy->period != 0u) && (state->cycle == 0u))
            {
                state->cycle  = policy->period;
                state->cyclic = TRUE;
            }
            if (state->repeat != 0u)
            {
                --state->repeat;
            }
        }
    }
    const boolean due =
        state->manual || state->cyclic || state->event || ((state->remaining != 0u) && (state->repeat == 0u));
    const boolean ready = (due || state->retry) && !state->busy && (state->delay == 0u);
    if (ready)
    {
        state->busy   = TRUE;
        state->manual = FALSE;
        state->retry  = FALSE;
        Com_StartTxDeadline(index);
        /* SWS_Com_00773, 00776: a retry alone never rephases a regular send. */
        if (!explicit_send && due)
        {
            state->cyclic = FALSE;
            if (state->event)
            {
                state->event = FALSE;
                if (policy->count != 0u)
                {
                    state->remaining = (uint16)policy->count + 1u;
                }
            }
            if (state->remaining != 0u)
            {
                state->repeat = policy->repetition;
            }
        }
    }
    return ready;
}

/* Caller-owned snapshots keep E2E and Crc outside COM_STATE. */
static COM_SEC_CODE E2E_P01ConfigType
Com_P01(const Com_ProtectionType *format, uint16 bits)
{
    const E2E_P01ConfigType config = {
        .DataLength    = bits,
        .DataID        = format->data_id,
        .CRCOffset     = (uint16)format->crc_byte * 8u,
        .CounterOffset = format->counter_bit,
        .DataIDMode    = E2E_P01_DATAID_BOTH};
    return config;
}
static COM_SEC_CODE E2E_P02ConfigType
Com_P02(const Com_ProtectionType *format, uint16 bits)
{
    E2E_P02ConfigType config = {.DataLength = bits};
    (void)memcpy(config.DataIDList, format->ids, sizeof(config.DataIDList));
    return config;
}
static COM_SEC_CODE E2E_P05ConfigType
Com_P05(const Com_ProtectionType *format, uint16 bits)
{
    const E2E_P05ConfigType config = {
        .DataLength      = bits,
        .DataID          = format->data_id,
        .Offset          = (uint16)format->crc_byte * 8u,
        .MaxDeltaCounter = format->delta};
    return config;
}
static COM_SEC_CODE boolean
Com_Protect(const Com_ProtectionType *format, uint8 *data, uint16 length, uint8 *counter)
{
    const uint16   bits = length * 8u;
    Std_ReturnType result;
    if (format->profile == COM_P01)
    {
        const E2E_P01ConfigType config = Com_P01(format, bits);
        E2E_P01ProtectStateType tx     = {*counter};
        result                         = E2E_P01Protect(&config, &tx, data);
        *counter                       = tx.Counter;
    }
    else if (format->profile == COM_P02)
    {
        const E2E_P02ConfigType config = Com_P02(format, bits);
        E2E_P02ProtectStateType tx     = {*counter};
        result                         = E2E_P02Protect(&config, &tx, data);
        *counter                       = tx.Counter;
    }
    else
    {
        const E2E_P05ConfigType config = Com_P05(format, bits);
        E2E_P05ProtectStateType tx     = {*counter};
        result                         = E2E_P05Protect(&config, &tx, data, length);
        *counter                       = tx.Counter;
    }
    return result == E2E_E_OK;
}
static COM_SEC_CODE Com_CheckType
Com_Check(const Com_ProtectionType *format, const uint8 *data, uint16 length, Com_ScheduleType *state)
{
    const uint16         bits = length * 8u;
    E2E_PCheckStatusType status;
    if (format->profile == COM_P05)
    {
        const E2E_P05ConfigType config = Com_P05(format, bits);
        E2E_P05CheckStateType   rx     = {.Counter = state->counter};
        const Std_ReturnType    result = E2E_P05Check(&config, &rx, data, length);
        status                         = E2E_P05MapStatusToSM(result, rx.Status);
        state->counter                 = rx.Counter;
    }
    else
    {
        /* Com uses a fixed gap per frame. P01/P02 increment tolerance before checking. */
        E2E_P01CheckStateType rx = {
            .LastValidCounter = state->counter,
            .WaitForFirstData = !state->seen,
            .NewDataAvailable = TRUE,
            .MaxDeltaCounter  = format->delta - 1u};
        if (format->profile == COM_P01)
        {
            const E2E_P01ConfigType config = Com_P01(format, bits);
            const Std_ReturnType    result = E2E_P01Check(&config, &rx, data);
            status                         = E2E_P01MapStatusToSM(result, rx.Status, FALSE);
        }
        else
        {
            const E2E_P02ConfigType config = Com_P02(format, bits);
            const Std_ReturnType    result = E2E_P02Check(&config, &rx, data);
            status                         = E2E_P02MapStatusToSM(result, rx.Status, FALSE);
        }
        state->counter = rx.LastValidCounter;
        state->seen    = !rx.WaitForFirstData;
    }
    Com_CheckType check = COM_E2E_ERROR;
    if (status == E2E_P_OK)
    {
        check = COM_E2E_OK;
    }
    else if (status == E2E_P_REPEATED)
    {
        check = COM_E2E_REPEATED;
    }
    else if (status == E2E_P_WRONGSEQUENCE)
    {
        check = COM_E2E_WRONG_SEQUENCE;
    }
    else
    { /* Reject CRC and API errors. */
    }
    return check;
}
static COM_SEC_CODE boolean
Com_Prepare(uint16 row, boolean manual, Com_SendContextType *context)
{
    context->generation = com_generation;
    boolean due         = manual || !tx_mode_false[row];
    if (com_configuration->policies != NULL_PTR)
    {
        const Com_PolicyType *policy = &com_configuration->policies[row];
        due                          = Com_Due(row, manual);
        context->hook                = policy->tx;
        if (due && (policy->protection != NULL_PTR))
        {
            context->protect = TRUE;
            context->format  = *policy->protection;
            if (context->format.profile == COM_P02)
            {
                (void)memcpy(context->ids, context->format.ids, sizeof(context->ids));
                context->format.ids = context->ids;
            }
            context->counter = schedules[row].counter;
        }
    }
    return due;
}

static COM_SEC_CODE boolean
Com_AllowSend(Com_SendContextType *context, uint16 row, PduIdType id, PduInfoType *info)
{
    boolean allowed = TRUE;
    if (context->hook != NULL_PTR)
    {
        const PduLengthType length = info->SduLength;
        const uint8        *bytes  = info->SduDataPtr;
        allowed                    = context->hook(id, info);
        allowed                    = allowed && (info->SduDataPtr == bytes) && (info->SduLength == length);
    }
    if (allowed && context->protect)
    {
        allowed = Com_Protect(&context->format, info->SduDataPtr, (uint16)info->SduLength, &context->counter);
    }
    SchM_Enter_Com_COM_STATE();
    if ((com_generation != context->generation) || transmit_stopped)
    {
        allowed = FALSE;
    }
    else if (com_configuration->policies != NULL_PTR)
    {
        schedules[row].busy = allowed;
    }
    else
    {
        /* No timing policy in the standalone configuration. */
    }
    SchM_Exit_Com_COM_STATE();
    return allowed;
}

/* Entered and returned with COM_STATE held. Recheck ownership after the callout. */
static COM_SEC_CODE boolean
Com_AllowReceive(uint16 index, PduIdType id, const PduInfoType *info)
{
    const Com_PolicyType   *policy       = &com_configuration->policies[index];
    const Com_RxCalloutType hook         = policy->rx;
    const uint32            generation   = com_generation;
    boolean                 allowed      = TRUE;
    const boolean           protected_rx = policy->protection != NULL_PTR;
    const uint8             length       = com_configuration->pdus[index].length;
    Com_ScheduleType        state        = schedules[index];
    Com_ProtectionType      format       = {COM_P01, 0u, 0u, 0u, 0u, NULL_PTR};
    uint8                   ids[16];
    if (protected_rx)
    {
        format = *policy->protection;
        if (format.profile == COM_P02)
        {
            (void)memcpy(ids, format.ids, sizeof(ids));
            format.ids = ids;
        }
    }
    SchM_Exit_Com_COM_STATE();
    if (hook != NULL_PTR)
    {
        allowed = hook(id, info);
    }
    if (protected_rx && allowed)
    {
        state.check = ((info->SduDataPtr != NULL_PTR) && (length == info->SduLength))
            ? Com_Check(&format, info->SduDataPtr, length, &state)
            : COM_E2E_ERROR;
        allowed     = state.check == COM_E2E_OK;
    }
    SchM_Enter_Com_COM_STATE();
    if ((generation != com_generation) || !receive_started)
    {
        allowed = FALSE;
    }
    else if (protected_rx)
    {
        schedules[index] = state;
    }
    else
    {
        /* A plain hook has no protection state. */
    }
    return allowed;
}

static inline COM_SEC_CODE void
Com_CommitSend(const Com_SendContextType *context, uint16 row)
{
    schedules[row].delay = com_configuration->policies[row].delay;
    if (context->protect)
    {
        schedules[row].counter = context->counter;
    }
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_RETRY_FAILED_TRANSMIT_REQUESTS == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00773, SWS_Com_00828. A refused attempt consumes neither MDT nor the E2E counter. */
static inline COM_SEC_CODE void
Com_Submitted(const Com_SendContextType *context, uint16 row, Std_ReturnType result)
{
    schedules[row].retry = result != E_OK;
    if (!schedules[row].retry)
    {
        Com_CommitSend(context, row);
    }
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* SWS_Com_00698. Every submission starts MDT, including a synchronous refusal. */
static inline COM_SEC_CODE void
Com_Submitted(const Com_SendContextType *context, uint16 row, Std_ReturnType result)
{
    (void)result;
    Com_CommitSend(context, row);
}
#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* Reserve the snapshot until the synchronous return. Com_TxConfirmation may
 * already have run inside transmit. */
static COM_SEC_CODE void
Com_FinishSend(const Com_SendContextType *context, uint16 row, Std_ReturnType result)
{
    SchM_Enter_Com_COM_STATE();
    if ((context->generation == com_generation) && (com_configuration != NULL_PTR) &&
        (com_configuration->policies != NULL_PTR))
    {
        schedules[row].busy = FALSE;
        Com_Submitted(context, row, result);
    }
    SchM_Exit_Com_COM_STATE();
}

/* Snapshot once, then run application and lower callbacks without COM_STATE. */
static COM_SEC_CODE Std_ReturnType
Com_Dispatch(PduIdType requested, uint16 position, boolean manual)
{
    PduIdType           id  = requested;
    uint16              row = position;
    uint8               bytes[COM_PAYLOAD_CAPACITY];
    PduInfoType         info     = {bytes, NULL_PTR, 0u};
    Com_TransmitType    transmit = NULL_PTR;
    Com_TxRejectionType observer = NULL_PTR;
    Std_ReturnType      status   = E_NOT_OK;
    Com_SendContextType context  = {0};
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && !transmit_stopped)
    {
        if (manual)
        {
            row = Com_FindPdu(id, FALSE);
        }
        if ((row < COM_PDU_CAPACITY) && (row < com_configuration->pdu_count))
        {
            const Com_PduConfigType *pdu = &com_configuration->pdus[row];
            status                       = E_OK;
            if (!pdu->receive)
            {
                const boolean due = Com_Prepare(row, manual, &context);
                if (due)
                {
                    id       = pdu->pdu;
                    transmit = com_configuration->transmit;
                    observer = com_configuration->tx_rejection;
                    Com_Pack(row, bytes);
                    info.SduLength = pdu->length;
                }
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    if (transmit != NULL_PTR)
    {
        const boolean allowed = Com_AllowSend(&context, row, id, &info);
        if (allowed)
        {
            const Std_ReturnType result = transmit(id, &info);
            Com_FinishSend(&context, row, result);
            if (result != E_OK)
            {
                observer(id, result);
            }
        }
    }
    return status;
}

static COM_SEC_CODE void
Com_StartSchedule(const Com_ConfigType *config, uint16 index)
{
    const Com_PduConfigType *pdu = &config->pdus[index];
    if ((config->policies != NULL_PTR) && (config->policies[index].protection != NULL_PTR))
    {
        const Com_ProfileType profile = config->policies[index].protection->profile;
        if (pdu->receive && (profile == COM_P05))
        {
            schedules[index].counter = 255u;
        }
        else
        {
            /* Zero is the initial counter. */
        }
    }
}

static COM_SEC_CODE void
Com_ChangeMode(uint16 index, boolean Mode)
{
    if ((tx_mode_false[index] == Mode) && (com_configuration->policies != NULL_PTR))
    {
        Com_ScheduleType *state = &schedules[index];
        /* SWS_Com_00835, 00773: NONE disables supervision but does not withdraw a refusal. */
        state->deadline              = 0u;
        state->monitored             = FALSE;
        state->cycle                 = 0u;
        state->cyclic                = FALSE;
        state->remaining             = 0u;
        const Com_PolicyType *policy = &com_configuration->policies[index];
        state->event                 = Mode && policy->direct && (policy->period == 0u);
    }
}

static COM_SEC_CODE boolean
Com_Filter(uint16 index, PduIdType id, const PduInfoType *info)
{
    boolean allowed = TRUE;
    if (com_configuration->policies != NULL_PTR)
    {
        const Com_PolicyType *policy = &com_configuration->policies[index];
        if ((policy->rx != NULL_PTR) || (policy->protection != NULL_PTR))
        {
            allowed = Com_AllowReceive(index, id, info);
        }
    }
    return allowed;
}

static COM_SEC_CODE void
Com_TriggerSignal(uint16 index)
{
    if (Com_GroupOf(com_configuration, index) == NULL_PTR)
    {
        Com_Request(index);
    }
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* No per-PDU policy, timers or protected payload storage in periodic-only builds. */
static COM_SEC_CODE inline void
Com_StartSchedule(const Com_ConfigType *config, uint16 index)
{
    (void)config;
    (void)index;
}

static COM_SEC_CODE inline void
Com_ChangeMode(uint16 index, boolean Mode)
{
    (void)index;
    (void)Mode;
}

static COM_SEC_CODE inline boolean
Com_Filter(uint16 index, PduIdType id, const PduInfoType *info)
{
    (void)index;
    (void)id;
    (void)info;
    return TRUE;
}

static COM_SEC_CODE inline void
Com_TriggerSignal(uint16 index)
{
    (void)index;
}

static COM_SEC_CODE inline void
Com_Request(uint16 row)
{
    (void)row;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define COM_START_SEC_CODE
#include "Com_MemMap.h"
COM_SEC_CODE void
Com_Init(const Com_ConfigType *config)
{
    const Std_ReturnType status = Com_ValidateConfig(config);
    SchM_Enter_Com_COM_STATE();
    Com_Reset();
    if (status == E_OK)
    {
        com_configuration = config;
        /* The same immutable layout was validated above. */
        (void)Com_SnapshotLayout(config, TRUE);
        uint16 index;
        uint32 offset          = 0u;
        uint32 deferred_offset = 0u;
        for (index = 0u; index < config->pdu_count; ++index)
        {
            const Com_PduConfigType *pdu = &config->pdus[index];
            const uint16             end = pdu->first_signal + pdu->signal_count;
            uint16                   row;
            Com_StartSchedule(config, index);
            if (COM_DEFERRED_CAPACITY != 0u)
            {
                deferred_rings[index].offset  = deferred_offset;
                deferred_offset              += ((uint32)pdu->length + 1u) * (uint32)pdu->deferred_depth;
            }
            for (row = pdu->first_signal; row < end; ++row)
            {
                signal_receives[row] = pdu->receive;
                if ((COM_ARRAY_CAPACITY != 0u) && (config->signals[row].type == COM_UINT8_N))
                {
                    array_offsets[row]  = offset;
                    offset             += config->signals[row].bit_length / COM_BITS_PER_BYTE;
                }
                Com_InitializeSignal(row);
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
}

COM_SEC_CODE void
Com_DeInit(void)
{
    SchM_Enter_Com_COM_STATE();
    Com_Reset();
    SchM_Exit_Com_COM_STATE();
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
COM_SEC_CODE Com_StatusType
Com_GetStatus(void)
{
    Com_StatusType status;
    SchM_Enter_Com_COM_STATE();
    status = (com_configuration == NULL_PTR) ? COM_UNINIT : COM_INIT;
    SchM_Exit_Com_COM_STATE();
    return status;
}

COM_SEC_CODE uint8
Com_SendSignal(Com_SignalIdType SignalId, const void *SignalDataPtr)
{
    uint8 result = COM_SERVICE_NOT_AVAILABLE;
    SchM_Enter_Com_COM_STATE();
    if (com_configuration != NULL_PTR)
    {
        const uint16 index = Com_FindSignal(SignalId);
        result             = E_NOT_OK;
        if ((index < COM_SIGNAL_CAPACITY) && (index < com_configuration->signal_count) && (SignalDataPtr != NULL_PTR) &&
            (!signal_receives[index]))
        {
            const Com_SignalConfigType *signal = &com_configuration->signals[index];
            if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
            {
                (void)memcpy(Com_ArrayBuffer(index), SignalDataPtr, signal->bit_length / COM_BITS_PER_BYTE);
                result = E_OK;
            }
            else if (Com_LoadSignal(signal, SignalDataPtr, Com_ScalarBuffer(index)) == TRUE)
            {
                result = E_OK;
            }
            else
            {
                /* Preserve the previous value on out-of-range writes. */
            }
            if (result == E_OK)
            {
                Com_TriggerSignal(index);
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    return result;
}

COM_SEC_CODE uint8
Com_ReceiveSignal(Com_SignalIdType SignalId, void *SignalDataPtr)
{
    uint8 result = COM_SERVICE_NOT_AVAILABLE;
    SchM_Enter_Com_COM_STATE();
    if (com_configuration != NULL_PTR)
    {
        const uint16 index = Com_FindSignal(SignalId);
        result             = E_NOT_OK;
        if ((index < COM_SIGNAL_CAPACITY) && (index < com_configuration->signal_count) && (SignalDataPtr != NULL_PTR) &&
            (signal_receives[index]))
        {
            const Com_SignalConfigType *signal = &com_configuration->signals[index];
            if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
            {
                (void)memcpy(SignalDataPtr, Com_ArrayBuffer(index), signal->bit_length / COM_BITS_PER_BYTE);
            }
            else
            {
                Com_StoreSignal(signal, *Com_ScalarBuffer(index), SignalDataPtr);
            }
            result = (receive_started == TRUE) ? E_OK : COM_SERVICE_NOT_AVAILABLE;
        }
    }
    SchM_Exit_Com_COM_STATE();
    return result;
}

COM_SEC_CODE boolean
Ecu_ComReadNotification(Com_SignalIdType id, void *value, boolean *lost)
{
    boolean copied = FALSE;
    SchM_Enter_Com_COM_STATE();
    if ((COM_SNAPSHOT_CAPACITY != 0u) && (com_configuration != NULL_PTR) &&
        (snapshot_row < com_configuration->signal_count) && (value != NULL_PTR) && (lost != NULL_PTR))
    {
        const Com_SignalConfigType *signal = &com_configuration->signals[snapshot_row];
        if (signal->signal_id == id)
        {
            if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
            {
                (void)memcpy(value, snapshot_delivery, Com_SnapshotWidth(signal));
            }
            else
            {
                Com_StoreSignal(signal, Com_SnapshotCode(0u), value);
            }
            *lost  = snapshot_lost;
            copied = TRUE;
        }
    }
    SchM_Exit_Com_COM_STATE();
    return copied;
}

static COM_SEC_CODE uint8
Com_SynchronizeGroup(Com_SignalGroupIdType id, boolean receive)
{
    uint8 result = COM_SERVICE_NOT_AVAILABLE;
    SchM_Enter_Com_COM_STATE();
    if ((COM_GROUP_CAPACITY != 0u) && (com_configuration != NULL_PTR))
    {
        const Com_SignalGroupConfigType *group = Com_FindGroup(id);
        result                                 = E_NOT_OK;
        if ((group != NULL_PTR) && (signal_receives[group->first_signal] == receive))
        {
            const uint16 end = group->first_signal + group->signal_count;
            uint16       row;
            for (row = group->first_signal; row < end; ++row)
            {
                Com_CopyShadow(row, receive);
            }
            if (!receive)
            {
                Com_Request(group->first_signal);
            }
            result = (receive && !receive_started) ? COM_SERVICE_NOT_AVAILABLE : E_OK;
        }
    }
    SchM_Exit_Com_COM_STATE();
    return result;
}

COM_SEC_CODE uint8
Com_SendSignalGroup(Com_SignalGroupIdType SignalGroupId)
{
    return Com_SynchronizeGroup(SignalGroupId, FALSE);
}

COM_SEC_CODE uint8
Com_ReceiveSignalGroup(Com_SignalGroupIdType SignalGroupId)
{
    return Com_SynchronizeGroup(SignalGroupId, TRUE);
}

static COM_SEC_CODE void
Com_ReadGroupMember(uint16 row, void *value, boolean snapshot, uint16 *offset)
{
    const Com_SignalConfigType *signal = &com_configuration->signals[row];
    const uint16                width  = Com_SnapshotWidth(signal);
    if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
    {
        const uint8 *const data = snapshot ? &snapshot_delivery[*offset] : &array_values[array_offsets[row]];
        (void)memcpy(value, data, width);
    }
    else
    {
        const uint32 raw = snapshot ? Com_SnapshotCode(*offset) : signal_values[row];
        Com_StoreSignal(signal, raw, value);
    }
    if (snapshot)
    {
        *offset += width;
    }
}

COM_SEC_CODE uint8
Ecu_ComReadGroup(Com_SignalGroupIdType id, void *const *members, uint16 count, boolean *lost)
{
    uint8 status = COM_SERVICE_NOT_AVAILABLE;
    SchM_Enter_Com_COM_STATE();
    if ((COM_GROUP_CAPACITY != 0u) && (com_configuration != NULL_PTR))
    {
        const Com_SignalGroupConfigType *group = Com_FindGroup(id);
        status                                 = E_NOT_OK;
        if ((group != NULL_PTR) && signal_receives[group->first_signal] && (count == group->signal_count))
        {
            const boolean snapshot = lost != NULL_PTR;
            boolean       valid    = !snapshot;
            uint16        member;
            uint16        offset = 0u;
            valid                = valid || ((COM_SNAPSHOT_CAPACITY != 0u) && (snapshot_row == group->first_signal));
            for (member = 0u; member < count; ++member)
            {
                valid = valid && (members[member] != NULL_PTR);
            }
            if (valid)
            {
                for (member = 0u; member < count; ++member)
                {
                    const uint16 row = group->first_signal + member;
                    Com_ReadGroupMember(row, members[member], snapshot, &offset);
                }
                if (snapshot)
                {
                    *lost = snapshot_lost;
                }
                status = (receive_started || snapshot) ? E_OK : COM_SERVICE_NOT_AVAILABLE;
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    return status;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_GROUP_CAPACITY != 0u)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

static COM_SEC_CODE boolean
Com_StageGroup(uint16 first, const void *const *members, uint16 count, boolean commit)
{
    uint16  member;
    boolean valid = TRUE;
    for (member = 0u; (member < count) && valid; ++member)
    {
        const uint16                row    = first + member;
        const Com_SignalConfigType *signal = &com_configuration->signals[row];
        if (members[member] == NULL_PTR)
        {
            valid = FALSE;
        }
        else if ((COM_ARRAY_CAPACITY != 0u) && (signal->type == COM_UINT8_N))
        {
            if (commit)
            {
                (void)memcpy(
                    &COM_ARRAY_SHADOW[array_offsets[row]],
                    members[member],
                    signal->bit_length / COM_BITS_PER_BYTE);
                Com_CopyShadow(row, FALSE);
            }
        }
        else
        {
            uint32 raw;
            valid = Com_LoadSignal(signal, members[member], &raw);
            if (valid && commit)
            {
                COM_SCALAR_SHADOW[row] = raw;
                signal_values[row]     = raw;
            }
        }
    }
    return valid;
}

COM_SEC_CODE uint8
Ecu_ComWriteGroup(Com_SignalGroupIdType id, const void *const *members, uint16 count)
{
    uint8 status = COM_SERVICE_NOT_AVAILABLE;
    SchM_Enter_Com_COM_STATE();
    if (com_configuration != NULL_PTR)
    {
        const Com_SignalGroupConfigType *group = Com_FindGroup(id);
        status                                 = E_NOT_OK;
        if ((group != NULL_PTR) && !signal_receives[group->first_signal] && (count == group->signal_count))
        {
            /* The borrowed record stays immutable through validation and commit. */
            const boolean valid = Com_StageGroup(group->first_signal, members, count, FALSE);
            if (valid)
            {
                if (Com_StageGroup(group->first_signal, members, count, TRUE))
                {
                    Com_Request(group->first_signal);
                    status = E_OK;
                }
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    return status;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

COM_SEC_CODE uint8
Ecu_ComWriteGroup(Com_SignalGroupIdType id, const void *const *members, uint16 count)
{
    (void)id;
    (void)members;
    (void)count;
    return COM_SERVICE_NOT_AVAILABLE;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"

/* No ComSignalDataInvalidValue is configurable: no signal can be invalidated (SWS_Com_00643). */
/* MR12 RULE 8.7 VIOLATION: standard API with external linkage (SWS_Com_00203) that no
 * module of the selected program calls; see the Com deviation record. */
COM_SEC_CODE uint8
Com_InvalidateSignal(Com_SignalIdType SignalId)
{
    (void)SignalId;
    return COM_SERVICE_NOT_AVAILABLE;
}

COM_SEC_CODE void
Com_IpduGroupStart(Com_IpduGroupIdType IpduGroupId, boolean Initialize)
{
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && (IpduGroupId == com_configuration->receive_group) &&
        (receive_started == FALSE))
    {
        receive_started = TRUE;
        Com_RestartRx(Initialize);
    }
    Com_UpdateTxGroup(IpduGroupId, FALSE);
    SchM_Exit_Com_COM_STATE();
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
COM_SEC_CODE void
Com_IpduGroupStop(Com_IpduGroupIdType IpduGroupId)
{
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && (IpduGroupId == com_configuration->receive_group))
    {
        receive_started = FALSE;
        if (COM_DEFERRED_CAPACITY != 0u)
        {
            uint16 index;
            for (index = 0u; index < com_configuration->pdu_count; ++index)
            {
                deferred_rings[index].count = 0u;
            }
        }
        Com_RestartRx(FALSE);
    }
    Com_UpdateTxGroup(IpduGroupId, TRUE);
    SchM_Exit_Com_COM_STATE();
}

COM_SEC_CODE void
Com_EnableReceptionDM(Com_IpduGroupIdType IpduGroupId)
{
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && (IpduGroupId == com_configuration->receive_group) && (monitoring == FALSE))
    {
        monitoring = TRUE;
        Com_RestartRx(FALSE);
    }
    SchM_Exit_Com_COM_STATE();
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
COM_SEC_CODE void
Com_DisableReceptionDM(Com_IpduGroupIdType IpduGroupId)
{
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && (IpduGroupId == com_configuration->receive_group))
    {
        monitoring = FALSE;
        Com_RestartRx(FALSE);
    }
    SchM_Exit_Com_COM_STATE();
}

COM_SEC_CODE void
Ecu_ComReceptionBeforeMain(boolean pending)
{
    SchM_Enter_Com_COM_STATE();
    reception_before_main = pending;
    SchM_Exit_Com_COM_STATE();
}

COM_SEC_CODE void
Com_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && (receive_started == TRUE) && (PduInfoPtr != NULL_PTR) &&
        ((PduInfoPtr->SduDataPtr != NULL_PTR) || (PduInfoPtr->SduLength == 0u)))
    {
        const uint16 index = Com_FindPdu(RxPduId, TRUE);
        if ((index < com_configuration->pdu_count) && (com_configuration->pdus[index].receive))
        {
            const Com_PduConfigType *pdu     = &com_configuration->pdus[index];
            const boolean            allowed = Com_Filter(index, RxPduId, PduInfoPtr);
            if (allowed)
            {
                /* I-PDU based DM is reset first, also for a short PDU (SWS_Com_00396). */
                if (monitoring == TRUE)
                {
                    Com_ReloadDeadline(index);
                }
                if ((COM_DEFERRED_CAPACITY != 0u) && (pdu->deferred_depth != 0u))
                {
                    Com_Defer(index, pdu, PduInfoPtr);
                }
                else
                {
                    Com_Unpack(pdu, PduInfoPtr);
                }
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    Com_Publish();
}

/* MR12 RULE 8.7 VIOLATION: standard API with external linkage (SWS_Com_00784) that no
 * module of the selected program calls; see the Com deviation record. */
COM_SEC_CODE void
Com_SwitchIpduTxMode(PduIdType PduId, boolean Mode)
{
    SchM_Enter_Com_COM_STATE();
    if (com_configuration != NULL_PTR)
    {
        const uint16 index = Com_FindPdu(PduId, FALSE);
        if ((index < com_configuration->pdu_count) && (!com_configuration->pdus[index].receive))
        {
            /* A mode change cancels the old sequence, but preserves MDT. */
            Com_ChangeMode(index, Mode);
            tx_mode_false[index] = (Mode == TRUE) ? FALSE : TRUE;
        }
    }
    SchM_Exit_Com_COM_STATE();
}

COM_SEC_CODE Std_ReturnType
Com_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Com_COM_STATE();
    if (!transmit_stopped && (com_configuration != NULL_PTR) && (PduInfoPtr != NULL_PTR) &&
        (PduInfoPtr->SduDataPtr != NULL_PTR))
    {
        const uint16 index = Com_FindPdu(TxPduId, FALSE);
        if ((index < com_configuration->pdu_count) && (!com_configuration->pdus[index].receive) &&
            (PduInfoPtr->SduLength >= com_configuration->pdus[index].length))
        {
            Com_Pack(index, PduInfoPtr->SduDataPtr);
            PduInfoPtr->SduLength = com_configuration->pdus[index].length;
            result                = E_OK;
        }
    }
    SchM_Exit_Com_COM_STATE();
    return result;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static inline COM_SEC_CODE Std_ReturnType
Com_SendManual(PduIdType PduId)
{
    return Com_Dispatch(PduId, 0u, TRUE);
}

COM_SEC_CODE void
Com_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    Com_NotificationType callbacks[COM_SIGNAL_CAPACITY];
    CbkHandleIdType      handles[COM_SIGNAL_CAPACITY];
    uint16               count = 0u;
    uint16               row;
    SchM_Enter_Com_COM_STATE();
    /* SWS_Com_00124, 00304: failed confirmation neither retries nor cancels supervision. */
    if ((result == E_OK) && !transmit_stopped && (com_configuration != NULL_PTR) &&
        (com_configuration->policies != NULL_PTR))
    {
        const uint16 index = Com_FindPdu(TxPduId, FALSE);
        if ((index < COM_PDU_CAPACITY) && (index < com_configuration->pdu_count))
        {
            Com_ScheduleType *state = &schedules[index];
            if (state->delay != 0u)
            {
                state->delay = com_configuration->policies[index].delay;
            }
            if (state->remaining != 0u)
            {
                --state->remaining;
            }
            if (state->remaining == 0u)
            {
                /* SWS_Com_00880, 00308: wait for all N+1 successful confirmations. */
                state->deadline = 0u;
            }
            if ((state->remaining == 0u) && (com_configuration->transfers != NULL_PTR))
            {
                const Com_PduConfigType *pdu = &com_configuration->pdus[index];
                const uint16             end = pdu->first_signal + pdu->signal_count;
                for (row = pdu->first_signal; row < end; ++row)
                {
                    const Com_NotificationType ack = com_configuration->transfers[row].ack;
                    if (ack != NULL_PTR)
                    {
                        callbacks[count] = ack;
                        handles[count]   = com_configuration->signals[row].callback_handle;
                        ++count;
                    }
                }
            }
        }
    }
    SchM_Exit_Com_COM_STATE();
    for (row = 0u; row < count; ++row)
    {
        callbacks[row](handles[row]);
    }
}

COM_SEC_CODE Com_CheckType
Ecu_ComCheckStatus(PduIdType id)
{
    Com_CheckType result = COM_E2E_ERROR;
    SchM_Enter_Com_COM_STATE();
    if (com_configuration != NULL_PTR)
    {
        const uint16 index = Com_FindPdu(id, TRUE);
        if ((index < COM_PDU_CAPACITY) && (index < com_configuration->pdu_count))
        {
            result = schedules[index].check;
        }
    }
    SchM_Exit_Com_COM_STATE();
    return result;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
static inline COM_SEC_CODE Std_ReturnType
Com_SendManual(PduIdType PduId)
{
    uint8               bytes[COM_PAYLOAD_CAPACITY];
    PduInfoType         info     = {bytes, NULL_PTR, 0u};
    Com_TransmitType    transmit = NULL_PTR;
    Com_TxRejectionType observer = NULL_PTR;
    SchM_Enter_Com_COM_STATE();
    if ((com_configuration != NULL_PTR) && !transmit_stopped)
    {
        const uint16 index = Com_FindPdu(PduId, FALSE);
        if ((index < com_configuration->pdu_count) && (!com_configuration->pdus[index].receive))
        {
            transmit = com_configuration->transmit;
            observer = com_configuration->tx_rejection;
            Com_Pack(index, bytes);
            info.SduLength = com_configuration->pdus[index].length;
        }
    }
    SchM_Exit_Com_COM_STATE();
    /* Started I-PDUs are triggered; without retry a lower rejection is not a stop (00348). */
    if (transmit != NULL_PTR)
    {
        const Std_ReturnType result = transmit(PduId, &info);
        if (result != E_OK)
        {
            observer(PduId, result);
        }
    }
    return (transmit != NULL_PTR) ? E_OK : E_NOT_OK;
}

COM_SEC_CODE void
Com_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    /* The selected periodic PDUs have no Tx ACK/NACK callback or Tx DM.
     * Lower acceptance/confirmation does not suppress the next periodic request.
     */
    (void)TxPduId;
    (void)result;
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
COM_SEC_CODE Std_ReturnType
Com_TriggerIPDUSend(PduIdType PduId)
{
    return Com_SendManual(PduId);
}

COM_SEC_CODE void
Ecu_ComMainFunctionRx(void)
{
    SchM_Enter_Com_COM_STATE();
    if ((COM_DEFERRED_CAPACITY != 0u) && (com_configuration != NULL_PTR) && receive_started)
    {
        Com_ProcessDeferred();
    }
    Com_CheckDeadlines();
    SchM_Exit_Com_COM_STATE();
    Com_Publish();
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#if (COM_EXTENDED == STD_ON)
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
COM_SEC_CODE void
Ecu_ComMainFunctionTx(void)
{
    uint16 index = 0u;
    while (index < COM_PDU_CAPACITY)
    {
        Com_TickTxDeadline(index);
        if (Com_Dispatch(0u, index, FALSE) != E_OK)
        {
            break;
        }
        ++index;
    }
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#else
#define COM_START_SEC_CODE
#include "Com_MemMap.h"
COM_SEC_CODE void
Ecu_ComMainFunctionTx(void)
{
    uint16  index = 0u;
    boolean more  = TRUE;
    while (more == TRUE)
    {
        uint8               bytes[COM_PAYLOAD_CAPACITY];
        PduInfoType         info     = {bytes, NULL_PTR, 0u};
        PduIdType           id       = 0u;
        Com_TransmitType    transmit = NULL_PTR;
        Com_TxRejectionType observer = NULL_PTR;
        SchM_Enter_Com_COM_STATE();
        more =
            ((index < COM_PDU_CAPACITY) && (com_configuration != NULL_PTR) && (index < com_configuration->pdu_count));
        if (more && !transmit_stopped && !com_configuration->pdus[index].receive && !tx_mode_false[index])
        {
            id       = com_configuration->pdus[index].pdu;
            transmit = com_configuration->transmit;
            observer = com_configuration->tx_rejection;
            Com_Pack(index, bytes);
            info.SduLength = com_configuration->pdus[index].length;
        }
        SchM_Exit_Com_COM_STATE();
        /* Without ComRetryFailedTransmitRequests a rejected PERIODIC request is not retried. */
        if (transmit != NULL_PTR)
        {
            const Std_ReturnType result = transmit(id, &info);
            if (result != E_OK)
            {
                observer(id, result);
            }
        }
        ++index;
    }
}

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"
#endif
