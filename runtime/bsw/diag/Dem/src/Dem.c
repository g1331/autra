/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dem.c
 *  @module    Dem  (BSW / Diagnostic)
 *  @brief     Diagnostic monitor state, UDS DTC queries and asynchronous NvM
 *             storage.
 *  @details   DEM_STATE protects monitor, operation-cycle and DTC state.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dem.h"
#include "Dem_Cfg.h"
#if (DEM_TRIGGER_FIM_REPORTS == STD_ON)
#include "FiM_Dem.h"
#endif
#include "Dem_Dcm.h"
#include "NvM.h"
#include "Det.h"
#include "SchM_Dem.h"
#include "Rte_DemCallbacks.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Dem.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Dem.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Dem_Cfg.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Dem_Cfg.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Dem_Dcm.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Dem_Dcm.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NVM_AR_RELEASE_MAJOR_VERSION) || !defined(NVM_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> NvM.h: missing AUTOSAR release"
#elif (NVM_AR_RELEASE_MAJOR_VERSION != 4U) || (NVM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> NvM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> SchM_Dem.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> SchM_Dem.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Rte_DemCallbacks.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Rte_DemCallbacks.h: incompatible AUTOSAR release"
#endif

#if (DEM_TRIGGER_FIM_REPORTS == STD_ON)
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FIM_AR_RELEASE_MAJOR_VERSION) || !defined(FIM_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> FiM_Dem.h: missing AUTOSAR release"
#elif (FIM_AR_RELEASE_MAJOR_VERSION != 4U) || (FIM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> FiM_Dem.h: incompatible AUTOSAR release"
#endif
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#if (DEM_TRIGGER_FIM_REPORTS == STD_ON)
#define DEM_NOTIFY_FIM(id, previous, current) Dem_NotifyFiM((id), (previous), (current))
#define DEM_INIT_FIM(error)                   Dem_InitFiM(error)
#else
#define DEM_NOTIFY_FIM(id, previous, current) ((void)0)
#define DEM_INIT_FIM(error)                   ((void)0)
#endif
#define DEM_INSTANCE_ID                    0u
#define DEM_API_OCCURRENCE                 0x19u
#define DEM_API_LOCK                       0x1au
#define DEM_API_UNLOCK                     0x1bu
#define DEM_API_FRAME_SELECT               0xb9u
#define DEM_API_FRAME_SIZE                 0x1fu
#define DEM_API_FRAME_READ                 0x1du
#define DEM_API_AVAILABLE                  0xbeu
#define DEM_API_EXTENDED                   0x6du
#define DEM_API_FRAME_DATA                 0x6Eu
#define DEM_API_FRAME_FILTER               0x3Fu
#define DEM_API_FRAME_NEXT                 0x3Au
#define DEM_API_FRAME_COUNT                0x5Au
#define DEM_API_MEMORY_OVERFLOW            0x32u
#define DEM_API_MEMORY_COUNT               0x35u
#define DEM_API_TRANSLATION                0x3Cu
#define DEM_API_SEVERITY_MASK              0xB2u
#define DEM_API_MONITOR                    0xB5u
#define DEM_API_SELECTION                  0xB8u
#define DEM_API_CLEAR_SELECTION            0xBBu
#define DEM_API_GET_DTC_STATUS             0x15u
#define DEM_API_GET_DTC                    0x0Du
#define DEM_API_GET_FDC                    0x3Eu
#define DEM_API_DEBOUNCING                 0x9Fu
#define DEM_API_RESET_DEBOUNCE             0x09u
#define DEM_API_RESET_EVENT                0x05u
#define DEM_API_RESET_MONITOR              0xC5u
#define DEM_E_WRONG_CONDITION              0x40u
#define DEM_E_UDS_STATUS_PROCESSING_FAILED 0x21u
#define DEM_API_INIT                       0x02u
#define DEM_API_SHUTDOWN                   0x03u
#define DEM_API_SET_EVENT_STATUS           0x04u
#define DEM_API_RESTART_CYCLE              0x08u
#define DEM_API_GET_EVENT_STATUS           0xB6u
#define DEM_API_SET_FILTER                 0x13u
#define DEM_API_GET_STATUS_MASK            0x16u
#define DEM_API_GET_COUNT                  0x17u
#define DEM_API_GET_NEXT_FDC               0x3Bu
#define DEM_API_GET_NEXT                   0x18u
#define DEM_API_CLEAR                      0x23u
#define DEM_API_DISABLE_SETTING            0x24u
#define DEM_API_ENABLE_SETTING             0x25u
#define DEM_API_SET_ENABLE_CONDITION       0x39u

#define DEM_API_SELECT_DTC      0xB7u
#define DEM_API_SET_CYCLE_STATE 0xF0u

#define DEM_E_WRONG_CONFIGURATION 0x10u
#define DEM_E_PARAM_POINTER       0x11u
#define DEM_E_PARAM_DATA          0x12u
#define DEM_E_UNINIT              0x20u

#define DEM_INITIAL_STATUS (DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TNCTOC)
#define DEM_STORED_MASK    (DEM_UDS_STATUS_PDTC | DEM_UDS_STATUS_CDTC | DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TFSLC)

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    uint64 first;
    uint64 recent;
    uint64 confirmed;
} Dem_OrderType;

typedef enum
{
    DEM_COLD,
    DEM_STOPPED,
    DEM_PREINITIALIZED,
    DEM_INITIALIZED
} Dem_PhaseType;
typedef enum
{
    DEM_CLEAR_IDLE,
    DEM_CLEAR_QUEUED,
    DEM_CLEAR_WRITING,
    DEM_CLEAR_OK,
    DEM_CLEAR_ERROR
} Dem_ClearStateType;
typedef struct
{
    uint64                    first;          /**< First failure sequence, zero until a failure. */
    uint64                    recent;         /**< Latest rising test-failed edge. */
    uint64                    confirmed;      /**< Sequence of entry into primary memory. */
    uint64                    pending_first;  /**< First queued rising edge in report order. */
    uint64                    pending_recent; /**< Last queued rising edge in report order. */
    uint8                     occurrences;    /**< Rising edges since storage, saturated at 255. */
    uint8                     since_first;    /**< Completed cycles since storage. */
    uint8                     since_last;     /**< Completed cycles since last failed test. */
    uint8                     failed_total;   /**< Completed cycles with TFTOC since storage. */
    boolean                   sampling;       /**< Reader owns the capture buffer outside DEM_STATE. */
    sint16                    counter;        /**< Saturated between the configured debounce thresholds. */
    uint8                     failed_cycles;  /**< Cycles with a qualified failure since the last clear. */
    Dem_UdsStatusByteType     status;
    Dem_MonitorStatusType     monitor;     /**< Synchronous result, independent of pending UDS work. */
    uint16                    pending;     /**< Number of alternating qualified edges still to apply. */
    boolean                   next_failed; /**< First pending edge, when pending is nonzero. */
    boolean                   reset;       /**< Apply a requested UDS reset before later edges. */
    Dem_InitMonitorReasonType reason;      /**< Highest priority initialization request, zero if none. */
} Dem_MonitorType;

typedef struct
{
    uint8   payload[DEM_IMAGE_SIZE]; /**< Immutable for NvM while the write is active. */
    boolean active;                  /**< TRUE from NvM admission through completion. */
} Dem_WriteType;

typedef struct
{
    uint16  events[DEM_RECORD_CAPACITY];  /**< Owners in configuration order. */
    uint8   numbers[DEM_RECORD_CAPACITY]; /**< Relative numbers for the same entries. */
    uint16  count;                        /**< Number of stored records when the filter was applied. */
    uint16  next;                         /**< Next unread record in this filter. */
    boolean valid;                        /**< A filter has been requested since initialization. */
} Dem_RecordFilterType;

typedef struct
{
    uint16 event;  /**< Selected event or DEM_EVENT_COUNT. */
    uint16 cursor; /**< Next candidate within the selection. */
    uint8  record; /**< Requested record, 255 selects all. */
} Dem_FrameSelectionType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
static DEM_SEC_VAR_CLEARED Dem_MonitorType dem_monitors[DEM_EVENT_COUNT];          /**< State by event index. */
static DEM_SEC_VAR_CLEARED boolean         dem_restart_pending[DEM_CYCLE_COUNT];   /**< PreInit requests. */
static DEM_SEC_VAR_CLEARED boolean         dem_cycle_active[DEM_CYCLE_COUNT];      /**< Explicit running state. */
static DEM_SEC_VAR_CLEARED boolean         dem_conditions[DEM_CONDITION_CAPACITY]; /**< TRUE allows reporting. */
static DEM_SEC_VAR_CLEARED Dem_PhaseType   dem_phase;                              /**< Current lifecycle phase. */
static DEM_SEC_VAR_CLEARED boolean         dem_setting;                            /**< TRUE accepts status changes. */
static DEM_SEC_VAR_CLEARED uint8           dem_immediate[DEM_IMAGE_SIZE]; /**< Bytes eligible for an online write. */

static DEM_SEC_VAR_CLEARED Dem_OrderType      dem_order[DEM_EVENT_COUNT]; /**< Published order per event. */
static DEM_SEC_VAR_CLEARED uint64             dem_sequence;     /**< Report order, restored from compact ranks. */
static DEM_SEC_VAR_CLEARED Dem_WriteType      dem_write;        /**< Single outstanding NvM snapshot. */
static DEM_SEC_VAR_CLEARED boolean            dem_dirty_online; /**< A new first confirmation requires a write. */
static DEM_SEC_VAR_CLEARED uint32             dem_selected_dtc; /**< Last selection, including unknown DTCs. */
static DEM_SEC_VAR_CLEARED boolean            dem_selected;     /**< A selection has been submitted. */
static DEM_SEC_VAR_CLEARED Std_ReturnType     dem_selection;    /**< Selection check for dependent calls. */
static DEM_SEC_VAR_CLEARED Dem_ClearStateType dem_clear;        /**< State of the client's current clear. */
static DEM_SEC_VAR_CLEARED boolean dem_filter_valid;         /**< Snapshot has been taken for the configured client. */
static DEM_SEC_VAR_CLEARED uint16  dem_locked;               /**< Protected event index or DEM_EVENT_COUNT. */
static DEM_SEC_VAR_CLEARED Dem_FrameSelectionType dem_frame; /**< Current freeze frame selection. */
static DEM_SEC_VAR_CLEARED Dem_RecordFilterType   dem_records;         /**< Independent freeze frame iterator. */
static DEM_SEC_VAR_CLEARED boolean                dem_filter_with_fdc; /**< Iterator was configured for FDC. */
static DEM_SEC_VAR_CLEARED sint8                  dem_filter_fdc[DEM_EVENT_COUNT]; /**< FDC at filter creation. */
static DEM_SEC_VAR_CLEARED uint16                 dem_filter_next;  /**< Index of the next possible match. */
static DEM_SEC_VAR_CLEARED uint16                 dem_filter_count; /**< Number of matching DTCs in the snapshot. */
static DEM_SEC_VAR_CLEARED uint8                  dem_filter_status[DEM_EVENT_COUNT]; /**< Snapshot of UDS bytes. */
static DEM_SEC_VAR_CLEARED boolean dem_filter_match[DEM_EVENT_COUNT]; /**< Membership in that snapshot. */
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"

#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
/** DEM_STATE protects live records and counters, reset at PreInit. */
static DEM_SEC_VAR_CLEARED uint8 dem_history[DEM_HISTORY_SIZE];
static DEM_SEC_VAR_CLEARED uint8 dem_protected[DEM_HISTORY_SIZE]; /**< Stable view while locked. */

#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Dem_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Dem_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (DEM_TRIGGER_FIM_REPORTS == STD_ON)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE void
Dem_NotifyFiM(Dem_EventIdType id, Dem_MonitorStatusType previous, Dem_MonitorStatusType current)
{
    if ((dem_phase == DEM_INITIALIZED) && (previous != current))
    {
        SchM_Exit_Dem_DEM_STATE();
        FiM_DemTriggerOnMonitorStatus(id);
        SchM_Enter_Dem_DEM_STATE();
    }
}

static DEM_SEC_CODE void
Dem_InitFiM(uint8 error)
{
    if (error == 0u)
    {
        FiM_DemInit();
    }
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif

#if (DEM_DEV_ERROR_DETECT == STD_ON)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE Std_ReturnType
Dem_Report(uint8 api, uint8 error, Std_ReturnType result)
{
    if (error != 0u)
    {
        (void)Det_ReportError(DEM_MODULE_ID, DEM_INSTANCE_ID, api, error);
    }
    return result;
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE Std_ReturnType
Dem_Report(uint8 api, uint8 error, Std_ReturnType result)
{
    (void)api;
    (void)error;
    return result;
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif

#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE uint16
Dem_FindEvent(Dem_EventIdType id)
{
    uint16 event = 0u;
    while ((event < DEM_EVENT_COUNT) && (Dem_Events[event].id != id))
    {
        ++event;
    }
    return event;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE uint32
Dem_AgeOffset(const Dem_HistoryConfigType *history)
{
    return (uint32)history->offset + ((uint32)history->size * history->count);
}

static DEM_SEC_CODE uint32
Dem_HistoryEnd(const Dem_HistoryConfigType *history)
{
    return Dem_AgeOffset(history) + ((history->threshold != 0u) ? 1u : 0u);
}

static DEM_SEC_CODE void
Dem_EraseHistory(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const uint32                       end     = Dem_HistoryEnd(history);
    for (uint32 i = history->offset; i < end; ++i)
    {
        dem_history[i] = 0u;
    }
}

static DEM_SEC_CODE void
Dem_SaveHistory(uint8 *image, uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const uint32                       end     = Dem_HistoryEnd(history);
    for (uint32 i = history->offset; i < end; ++i)
    {
        image[(DEM_EVENT_COUNT * 2u) + i] = dem_history[i];
    }
}

static DEM_SEC_CODE void
Dem_RestoreHistory(uint16 event)
{
    const Dem_HistoryConfigType *const history  = &Dem_History[event];
    const uint32                       end      = Dem_HistoryEnd(history);
    const uint32                       offset   = (uint32)event * 2u;
    const boolean                      restored = (Dem_NvRam[offset] & DEM_UDS_STATUS_CDTC) != 0u;
    for (uint32 i = history->offset; i < end; ++i)
    {
        const uint32 index = (DEM_EVENT_COUNT * 2u) + i;
        if (restored)
        {
            dem_history[i] = Dem_NvRam[index];
        }
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE void
Dem_EraseHistory(uint16 event)
{
    (void)event;
}

static DEM_SEC_CODE void
Dem_SaveHistory(uint8 *image, uint16 event)
{
    (void)image;
    (void)event;
}

static DEM_SEC_CODE void
Dem_RestoreHistory(uint16 event)
{
    (void)event;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

/* Preserve the relative order even when a shutdown-only event is absent from
 * the online image. Ranks are compacted independently for each query. */
static DEM_SEC_CODE uint32
Dem_EntryOffset(uint16 event)
{
    return (DEM_EVENT_COUNT * 2u) + DEM_HISTORY_SIZE + ((uint32)event * 10u);
}

static DEM_SEC_CODE void
Dem_PutRank(uint8 *image, uint32 offset, uint16 rank)
{
    image[offset]      = (uint8)(rank & 0xffu);
    image[offset + 1u] = (uint8)(rank >> 8u);
}

static DEM_SEC_CODE uint64
Dem_GetRank(uint32 offset)
{
    const uint64 rank = (uint64)Dem_NvRam[offset] + ((uint64)Dem_NvRam[offset + 1u] * 256u);
    return rank;
}

static DEM_SEC_CODE void
Dem_SaveOrder(uint8 *image)
{
    for (uint16 i = 0u; i < DEM_EVENT_COUNT; ++i)
    {
        const uint32               offset    = Dem_EntryOffset(i);
        const Dem_OrderType *const a         = &dem_order[i];
        uint16                     first     = 0u;
        uint16                     recent    = 0u;
        uint16                     confirmed = 0u;
        for (uint16 j = 0u; j < DEM_EVENT_COUNT; ++j)
        {
            const Dem_OrderType *const b = &dem_order[j];
            if ((b->first != 0u) && (b->first <= a->first))
            {
                ++first;
            }
            if ((b->recent != 0u) && (b->recent <= a->recent))
            {
                ++recent;
            }
            if ((b->confirmed != 0u) && (b->confirmed <= a->confirmed))
            {
                ++confirmed;
            }
        }
        Dem_PutRank(image, offset + 4u, first);
        Dem_PutRank(image, offset + 6u, recent);
        Dem_PutRank(image, offset + 8u, confirmed);
    }
}

static DEM_SEC_CODE void
Dem_RestoreEntry(uint16 event)
{
    const uint32           offset = Dem_EntryOffset(event);
    Dem_MonitorType *const state  = &dem_monitors[event];
    state->occurrences            = Dem_NvRam[offset];
    state->since_first            = Dem_NvRam[offset + 1u];
    state->since_last             = Dem_NvRam[offset + 2u];
    state->failed_total           = Dem_NvRam[offset + 3u];
    state->first                  = Dem_GetRank(offset + 4u);
    state->recent                 = Dem_GetRank(offset + 6u);
    state->confirmed              = Dem_GetRank(offset + 8u);
    dem_order[event]              = (Dem_OrderType){state->first, state->recent, state->confirmed};
}

static DEM_SEC_CODE void
Dem_Encode(uint8 *image, uint16 event)
{
    const uint32 offset                = (uint32)event * 2u;
    image[offset]                      = (dem_monitors[event].status & DEM_STORED_MASK) ^ DEM_UDS_STATUS_TNCSLC;
    image[offset + 1u]                 = dem_monitors[event].failed_cycles;
    const uint32                 entry = Dem_EntryOffset(event);
    const Dem_MonitorType *const state = &dem_monitors[event];
    image[entry]                       = state->occurrences;
    image[entry + 1u]                  = state->since_first;
    image[entry + 2u]                  = state->since_last;
    image[entry + 3u]                  = state->failed_total;
    dem_order[event]                   = (Dem_OrderType){state->first, state->recent, state->confirmed};
    Dem_SaveHistory(image, event);
}

static DEM_SEC_CODE void
Dem_Publish(uint16 event)
{
    if ((Dem_Events[event].policy == DEM_IMMEDIATE_AT_FIRST_OCCURRENCE) && (dem_phase == DEM_INITIALIZED))
    {
        Dem_Encode(dem_immediate, event);
        dem_dirty_online = TRUE;
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE void
Dem_Age(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    Dem_MonitorType *const             monitor = &dem_monitors[event];
    const uint8                        status  = monitor->status;
    if ((history->threshold != 0u) && ((status & DEM_UDS_STATUS_CDTC) != 0u) && ((status & DEM_UDS_STATUS_TF) == 0u) &&
        (!history->tested || ((status & DEM_UDS_STATUS_TNCTOC) == 0u)) &&
        (!history->clean || ((status & DEM_UDS_STATUS_TFTOC) == 0u)))
    {
        const uint32 age = Dem_AgeOffset(history);
        if (dem_history[age] >= (history->threshold - 1u))
        {
            monitor->status        &= (uint8)~DEM_UDS_STATUS_CDTC;
            monitor->failed_cycles  = 0u;
            monitor->occurrences    = 0u;
            monitor->since_first    = 0u;
            monitor->since_last     = 0u;
            monitor->failed_total   = 0u;
            monitor->first          = 0u;
            monitor->recent         = 0u;
            monitor->confirmed      = 0u;
            Dem_EraseHistory(event);
        }
        else
        {
            ++dem_history[age];
        }
        Dem_Publish(event);
    }
}

static DEM_SEC_CODE void
Dem_ResetAge(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    if (history->threshold != 0u)
    {
        const uint32 age = Dem_AgeOffset(history);
        if (dem_history[age] != 0u)
        {
            dem_history[age] = 0u;
            Dem_Publish(event);
        }
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE void
Dem_Age(uint16 event)
{
    (void)event;
}

static DEM_SEC_CODE void
Dem_ResetAge(uint16 event)
{
    (void)event;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

/* DEM_CONDITION_COUNT requests an unconditional group check. Otherwise
 * the group must also contain the condition that just changed. */
static DEM_SEC_CODE boolean
Dem_ConditionsFulfilled(uint16 event, uint16 changed)
{
    const Dem_EventConfigType *const config   = &Dem_Events[event];
    boolean                          affected = changed == DEM_CONDITION_COUNT;
    boolean                          enabled  = TRUE;
    for (uint16 i = 0u; (i < config->condition_count) && enabled; ++i)
    {
        const uint32 reference = config->condition_offset + i;
        if (reference < DEM_CONDITION_REF_CAPACITY)
        {
            const uint16 condition = Dem_EventConditionRefs[reference];
            enabled                = (condition < DEM_CONDITION_CAPACITY) && dem_conditions[condition];
            affected               = affected || (condition == changed);
        }
        else
        {
            enabled = FALSE;
        }
    }
    return enabled && affected;
}

static DEM_SEC_CODE boolean
Dem_Enabled(uint16 event)
{
    return dem_setting && dem_cycle_active[Dem_Events[event].cycle] &&
        Dem_ConditionsFulfilled(event, DEM_CONDITION_COUNT);
}

static DEM_SEC_CODE boolean
Dem_IsSelected(uint16 event)
{
    return (dem_selected_dtc == DEM_DTC_GROUP_ALL_DTCS) || (Dem_Events[event].dtc == dem_selected_dtc);
}

static DEM_SEC_CODE boolean
Dem_Accepts(uint16 event)
{
    return Dem_Enabled(event) &&
        !(((dem_clear == DEM_CLEAR_QUEUED) || (dem_clear == DEM_CLEAR_WRITING)) && Dem_IsSelected(event));
}

/* Called with DEM_STATE held. Callbacks may query the published state. */
static DEM_SEC_CODE void
Dem_Notify(uint16 event, Dem_MonitorType before)
{
    const Dem_EventConfigType *const config = &Dem_Events[event];
    const Dem_MonitorType            after  = dem_monitors[event];
    DEM_NOTIFY_FIM(config->id, before.monitor, after.monitor);
    if ((dem_phase == DEM_INITIALIZED) && (before.monitor != after.monitor) && (config->monitor_changed != NULL_PTR))
    {
        SchM_Exit_Dem_DEM_STATE();
        /* Notification return values do not affect the transition. */
        (void)config->monitor_changed();
        SchM_Enter_Dem_DEM_STATE();
    }
    if ((before.status != after.status) && (config->uds_changed != NULL_PTR))
    {
        SchM_Exit_Dem_DEM_STATE();
        (void)config->uds_changed(before.status, after.status);
        SchM_Enter_Dem_DEM_STATE();
    }
}

static DEM_SEC_CODE void
Dem_RequestInit(uint16 event, Dem_InitMonitorReasonType reason)
{
    Dem_MonitorType *const state = &dem_monitors[event];
    if ((state->reason == 0u) || (reason < state->reason))
    {
        state->reason = reason;
    }
}

static DEM_SEC_CODE void
Dem_Increment(uint8 *value)
{
    if (*value < 255u)
    {
        ++(*value);
    }
}

static DEM_SEC_CODE void
Dem_UpdateQualified(uint16 event, boolean failed)
{
    const Dem_EventConfigType *const config   = &Dem_Events[event];
    Dem_MonitorType *const           monitor  = &dem_monitors[event];
    monitor->status                          &= (uint8) ~(DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TNCTOC);
    if (failed)
    {
        if (((monitor->status & DEM_UDS_STATUS_TFTOC) == 0u) && (monitor->failed_cycles < config->confirmation))
        {
            ++monitor->failed_cycles;
        }
        const boolean rising = (monitor->status & DEM_UDS_STATUS_TF) == 0u;
        monitor->since_last  = 0u;
        if (rising)
        {
            if (monitor->first == 0u)
            {
                monitor->first = monitor->pending_first;
            }
            monitor->recent = monitor->pending_recent;
        }
        monitor->status |= DEM_UDS_STATUS_TF | DEM_UDS_STATUS_TFTOC | DEM_UDS_STATUS_PDTC | DEM_UDS_STATUS_TFSLC;
        if ((monitor->failed_cycles == config->confirmation) && ((monitor->status & DEM_UDS_STATUS_CDTC) == 0u))
        {
            monitor->status      |= DEM_UDS_STATUS_CDTC;
            monitor->confirmed    = monitor->pending_first;
            monitor->occurrences  = 1u;
            Dem_Publish(event);
        }
        else if (rising && ((monitor->status & DEM_UDS_STATUS_CDTC) != 0u))
        {
            /* SWS_Dem_01237: only the first storage trigger requests an online write. */
            Dem_Increment(&monitor->occurrences);
        }
        else
        {
            /* Repeated failures and unconfirmed events keep their count. */
        }
        Dem_ResetAge(event);
    }
    else
    {
        monitor->status &= (uint8)~DEM_UDS_STATUS_TF;
    }
}

static DEM_SEC_CODE void
Dem_FlushEvent(uint16 event)
{
    Dem_MonitorType *const state = &dem_monitors[event];
    if (state->reset)
    {
        const Dem_MonitorType before  = *state;
        state->reset                  = FALSE;
        state->status                &= (uint8)~DEM_UDS_STATUS_TF;
        Dem_Notify(event, before);
    }
    /* Fixed budget excludes reports made by callbacks from this batch. */
    uint16 remaining = state->pending;
    while ((remaining != 0u) && (state->pending != 0u))
    {
        const Dem_MonitorType before = *state;
        Dem_UpdateQualified(event, state->next_failed);
        state->next_failed = !state->next_failed;
        --state->pending;
        if (state->pending == 0u)
        {
            state->pending_first  = 0u;
            state->pending_recent = 0u;
        }
        --remaining;
        Dem_Notify(event, before);
    }
}

static DEM_SEC_CODE void
Dem_Flush(void)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        Dem_FlushEvent(event);
        const Dem_InitMonitorReasonType reason = dem_monitors[event].reason;
        dem_monitors[event].reason             = 0u;
        if ((reason != 0u) && (Dem_Events[event].init_monitor != NULL_PTR))
        {
            SchM_Exit_Dem_DEM_STATE();
            /* The monitor owns its initialization outcome. */
            (void)Dem_Events[event].init_monitor(reason);
            SchM_Enter_Dem_DEM_STATE();
        }
    }
}

static DEM_SEC_CODE void
Dem_Qualify(uint16 event, boolean failed)
{
    Dem_MonitorType *const      state  = &dem_monitors[event];
    const Dem_MonitorStatusType status = failed ? DEM_MONITOR_STATUS_TF : 0u;
    if ((state->pending == 0u) || (state->monitor != status))
    {
        if (state->pending == 0u)
        {
            state->next_failed = failed;
        }
        if (state->pending < 65535u)
        {
            /* A repeat in a later cycle can confirm without a new TF edge. */
            if (failed)
            {
                ++dem_sequence;
                if (state->pending_first == 0u)
                {
                    state->pending_first = dem_sequence;
                }
                state->pending_recent = dem_sequence;
            }
            ++state->pending;
        }
        else
        {
            SchM_Exit_Dem_DEM_STATE();
            (void)Det_ReportRuntimeError(
                DEM_MODULE_ID,
                DEM_INSTANCE_ID,
                DEM_API_SET_EVENT_STATUS,
                DEM_E_UDS_STATUS_PROCESSING_FAILED);
            SchM_Enter_Dem_DEM_STATE();
        }
    }
    state->monitor = status;
}

static DEM_SEC_CODE void
Dem_Debounce(uint16 event, Dem_EventStatusType report)
{
    const Dem_EventConfigType *const config  = &Dem_Events[event];
    Dem_MonitorType *const           monitor = &dem_monitors[event];
    sint32                           counter = monitor->counter;
    switch (report)
    {
        case DEM_EVENT_STATUS_FAILED:
            counter = config->failed_threshold;
            break;
        case DEM_EVENT_STATUS_PASSED:
            counter = config->passed_threshold;
            break;
        case DEM_EVENT_STATUS_PREFAILED:
            counter += (sint32)config->increment;
            break;
        default:
            counter -= (sint32)config->decrement;
            break;
    }
    if (counter >= config->failed_threshold)
    {
        monitor->counter = config->failed_threshold;
        Dem_Qualify(event, TRUE);
    }
    else if (counter <= config->passed_threshold)
    {
        monitor->counter = config->passed_threshold;
        Dem_Qualify(event, FALSE);
    }
    else
    {
        monitor->counter = (sint16)counter;
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_FRAME_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
/* Sample one complete DID set outside DEM_STATE. No partial values are published. */
static DEM_SEC_CODE boolean
Dem_Sample(uint16 event, uint8 *frame)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    boolean                            valid   = TRUE;
    uint32                             pos     = 2u;
    frame[1]                                   = history->did_count;
    for (uint16 i = 0u; (i < history->did_count) && valid; ++i)
    {
        const Dem_DidType *const did = &history->dids[i];
        if ((pos + 2u + did->length) <= DEM_FRAME_SIZE)
        {
            frame[pos]       = (uint8)(did->id / 256u);
            frame[pos + 1u]  = (uint8)(did->id % 256u);
            valid            = did->read(&frame[pos + 2u]) == E_OK;
            pos             += (uint32)did->length + 2u;
        }
        else
        {
            valid = FALSE;
        }
    }
    return valid && (pos == history->size);
}

static DEM_SEC_CODE void
Dem_Capture(uint16 event, const uint8 *frame)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    uint32                             pos     = history->offset;
    for (uint16 i = 0u; i < history->count; ++i)
    {
        dem_history[pos] = history->numbers[i];
        for (uint32 byte = 1u; byte < history->size; ++byte)
        {
            dem_history[pos + byte] = frame[byte];
        }
        pos += history->size;
    }
}

static DEM_SEC_CODE Std_ReturnType
Dem_ProcessReport(uint16 event, Dem_EventStatusType report)
{
    uint8          frame[DEM_FRAME_SIZE] = {0};
    Std_ReturnType result                = E_OK;
    boolean        sampled               = FALSE;
    if (Dem_History[event].count != 0u)
    {
        const Dem_MonitorType *const     monitor = &dem_monitors[event];
        const Dem_EventConfigType *const config  = &Dem_Events[event];
        const boolean                    failing = (report == DEM_EVENT_STATUS_FAILED) ||
            ((report == DEM_EVENT_STATUS_PREFAILED) && (config->increment != 0u) &&
             (((sint32)monitor->counter + (sint32)config->increment) >= config->failed_threshold));
        if (failing && ((monitor->pending == 0u) || ((monitor->pending == 1u) && !monitor->next_failed)) &&
            ((monitor->status & (DEM_UDS_STATUS_CDTC | DEM_UDS_STATUS_TFTOC)) == 0u) &&
            ((dem_phase == DEM_PREINITIALIZED) || ((monitor->failed_cycles + 1u) >= config->confirmation)))
        {
            dem_monitors[event].sampling = TRUE;
            SchM_Exit_Dem_DEM_STATE();
            sampled = Dem_Sample(event, frame);
            SchM_Enter_Dem_DEM_STATE();
            dem_monitors[event].sampling = FALSE;
            if ((dem_phase == DEM_STOPPED) || !Dem_Accepts(event))
            {
                result = E_NOT_OK;
            }
        }
    }
    if (result == E_OK)
    {
        Dem_Debounce(event, report);
        if (sampled && (dem_monitors[event].monitor == DEM_MONITOR_STATUS_TF))
        {
            Dem_Capture(event, frame);
        }
    }
    return result;
}

static DEM_SEC_CODE void
Dem_FilterRecords(void)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        const Dem_HistoryConfigType *const history = &Dem_History[event];
        uint32                             pos     = history->offset;
        for (uint16 i = 0u; (i < history->count) && (dem_records.count < DEM_RECORD_CAPACITY); ++i)
        {
            if (((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u) && (dem_history[pos] == history->numbers[i]))
            {
                dem_records.events[dem_records.count]  = event;
                dem_records.numbers[dem_records.count] = history->numbers[i];
                ++dem_records.count;
            }
            pos += history->size;
        }
    }
}

static DEM_SEC_CODE Std_ReturnType
Dem_ReadDid(uint16 event, uint8 record, uint16 id, uint8 *data, uint16 *size)
{
    Std_ReturnType                     result  = DEM_NO_SUCH_ELEMENT;
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    uint32                             pos     = history->offset;
    for (uint16 i = 0u; i < history->count; ++i)
    {
        if ((record == history->numbers[i]) && (dem_history[pos] == record) &&
            ((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u))
        {
            /* Skip the number and DID count. Each payload follows its two-byte identifier. */
            uint32 offset = pos + 2u;
            for (uint16 j = 0u; j < history->did_count; ++j)
            {
                const Dem_DidType *const did = &history->dids[j];
                if (did->id == id)
                {
                    result = DEM_BUFFER_TOO_SMALL;
                    if (*size >= did->length)
                    {
                        for (uint16 k = 0u; k < did->length; ++k)
                        {
                            data[k] = dem_history[offset + 2u + k];
                        }
                        *size  = did->length;
                        result = E_OK;
                    }
                }
                offset += (uint32)did->length + 2u;
            }
        }
        pos += history->size;
    }
    return result;
}

static DEM_SEC_CODE void
Dem_Protect(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const boolean                      stored  = (dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u;
    const uint32                       end     = Dem_HistoryEnd(history);
    for (uint32 i = history->offset; i < end; ++i)
    {
        dem_protected[i] = stored ? dem_history[i] : 0u;
    }
}

static DEM_SEC_CODE Std_ReturnType
Dem_Frame(uint32 *total, uint8 *data, uint16 *capacity)
{
    const uint16                       event   = dem_frame.event;
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const boolean                      locked  = dem_locked == event;
    const uint8 *const                 view    = locked ? dem_protected : dem_history;
    const boolean                      stored  = locked || ((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u);
    Std_ReturnType                     result  = DEM_NO_SUCH_ELEMENT;
    uint32                             size    = 0u;
    uint32                             pos     = history->offset;
    for (uint16 i = 0u; i < history->count; ++i)
    {
        if ((dem_frame.record == 0xffu) || (history->numbers[i] == dem_frame.record))
        {
            const boolean present = stored && (view[pos] == history->numbers[i]);
            if (total != NULL_PTR)
            {
                result = E_OK;
                if (present)
                {
                    size += history->size;
                }
            }
            else if ((i >= dem_frame.cursor) && (present || (dem_frame.record != 0xffu)))
            {
                const uint16 length = present ? history->size : 0u;
                if (*capacity < length)
                {
                    result = DEM_BUFFER_TOO_SMALL;
                }
                else
                {
                    for (uint16 k = 0u; k < length; ++k)
                    {
                        data[k] = view[pos + k];
                    }
                    *capacity        = length;
                    dem_frame.cursor = i + 1u;
                    result           = E_OK;
                }
                break;
            }
            else
            {
                /* Skip preceding or absent records in a wildcard selection. */
            }
        }
        pos += history->size;
    }
    if ((total != NULL_PTR) && ((result == E_OK) || (dem_frame.record == 0xffu)))
    {
        *total = size;
        result = E_OK;
    }
    return result;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE Std_ReturnType
Dem_ProcessReport(uint16 event, Dem_EventStatusType report)
{
    Dem_Debounce(event, report);
    return E_OK;
}

static DEM_SEC_CODE void
Dem_FilterRecords(void)
{ /* No configured freeze frames. */
}

static DEM_SEC_CODE Std_ReturnType
Dem_ReadDid(uint16 event, uint8 record, uint16 id, uint8 *data, uint16 *size)
{
    (void)event;
    (void)record;
    (void)id;
    (void)data;
    (void)size;
    return DEM_NO_SUCH_ELEMENT;
}

static DEM_SEC_CODE void
Dem_Protect(uint16 event)
{
    (void)event;
}

static DEM_SEC_CODE Std_ReturnType
Dem_Frame(uint32 *total, uint8 *data, uint16 *capacity)
{
    (void)data;
    (void)capacity;
    Std_ReturnType result = DEM_NO_SUCH_ELEMENT;
    if ((dem_frame.record == 0xffu) && (total != NULL_PTR))
    {
        *total = 0u;
        result = E_OK;
    }
    return result;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_SEC_CODE void
Dem_FinishCycle(uint16 cycle)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        if (Dem_Events[event].cycle == cycle)
        {
            Dem_MonitorType *const monitor = &dem_monitors[event];
            Dem_FlushEvent(event);
            const Dem_MonitorType before = *monitor;
            if ((monitor->status & (DEM_UDS_STATUS_TFTOC | DEM_UDS_STATUS_TNCTOC)) == 0u)
            {
                monitor->status &= (uint8)~DEM_UDS_STATUS_PDTC;
                if ((monitor->status & DEM_UDS_STATUS_CDTC) == 0u)
                {
                    monitor->failed_cycles = 0u;
                }
            }
            if ((monitor->status & DEM_UDS_STATUS_CDTC) != 0u)
            {
                Dem_Increment(&monitor->since_first);
                Dem_Increment(&monitor->since_last);
                if ((monitor->status & DEM_UDS_STATUS_TFTOC) != 0u)
                {
                    Dem_Increment(&monitor->failed_total);
                }
            }
            Dem_Age(event);
            monitor->status  &= (uint8)~DEM_UDS_STATUS_TFTOC;
            monitor->status  |= DEM_UDS_STATUS_TNCTOC;
            monitor->counter  = 0;
            monitor->monitor |= DEM_MONITOR_STATUS_TNCTOC;
            Dem_Notify(event, before);
        }
    }
}

static DEM_SEC_CODE void
Dem_Restart(uint16 cycle)
{
    if (dem_cycle_active[cycle])
    {
        Dem_FinishCycle(cycle);
    }
    dem_cycle_active[cycle]    = TRUE;
    dem_restart_pending[cycle] = FALSE;
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        if (Dem_Events[event].cycle == cycle)
        {
            Dem_RequestInit(event, DEM_INIT_MONITOR_RESTART);
        }
    }
}

static DEM_SEC_CODE void
Dem_ProcessRestarts(void)
{
    for (uint16 cycle = 0u; cycle < DEM_CYCLE_COUNT; ++cycle)
    {
        if (dem_restart_pending[cycle])
        {
            Dem_Restart(cycle);
        }
    }
}

static DEM_SEC_CODE Std_ReturnType
Dem_ChangeCycle(uint8 api, uint8 id, Dem_OperationCycleStateType state, boolean restart)
{
    uint8  error = 0u;
    uint16 cycle = 0u;
    while ((cycle < DEM_CYCLE_COUNT) && (Dem_Cycles[cycle] != id))
    {
        ++cycle;
    }
    SchM_Enter_Dem_DEM_STATE();
    if ((dem_phase != DEM_INITIALIZED) && !(restart && (dem_phase == DEM_PREINITIALIZED)))
    {
        error = DEM_E_UNINIT;
    }
    else if ((cycle == DEM_CYCLE_COUNT) || (state > DEM_CYCLE_STATE_END))
    {
        error = DEM_E_PARAM_DATA;
    }
    else if (dem_phase == DEM_PREINITIALIZED)
    {
        dem_restart_pending[cycle] = TRUE;
    }
    else if (restart)
    {
        Dem_Restart(cycle);
    }
    else
    {
        if (dem_cycle_active[cycle] && (state == DEM_CYCLE_STATE_END))
        {
            Dem_FinishCycle(cycle);
        }
        dem_cycle_active[cycle] = (state == DEM_CYCLE_STATE_START);
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, (error == 0u) ? E_OK : E_NOT_OK);
}

static DEM_SEC_CODE uint8
Dem_CheckClient(uint8 client)
{
    uint8 error = 0u;
    if (dem_phase != DEM_INITIALIZED)
    {
        error = DEM_E_UNINIT;
    }
    else if (client != DEM_CLIENT_ID)
    {
        error = DEM_E_WRONG_CONFIGURATION;
    }
    else
    {
        /* The configured Dcm client is active. */
    }
    return error;
}

static DEM_SEC_CODE uint8
Dem_CheckMemory(uint8 client, Dem_DTCOriginType origin, boolean output)
{
    uint8 error = Dem_CheckClient(client);
    if (error == 0u)
    {
        if (!output)
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if (origin != DEM_DTC_ORIGIN_PRIMARY_MEMORY)
        {
            error = DEM_E_PARAM_DATA;
        }
        else
        {
            /* The sole configured primary memory is available. */
        }
    }
    return error;
}

static DEM_SEC_CODE sint8
Dem_Fdc(uint16 event)
{
    const sint32                     count  = dem_monitors[event].counter;
    const Dem_EventConfigType *const config = &Dem_Events[event];
    const sint32                     scaled =
        (count >= 0) ? ((count * 127) / config->failed_threshold) : ((count * (-128)) / config->passed_threshold);
    return (sint8)scaled;
}

static DEM_SEC_CODE void
Dem_SnapshotFilter(uint8 mask, boolean with_fdc)
{
    const uint8 supported = mask & DEM_STATUS_MASK;
    dem_filter_with_fdc   = with_fdc;
    dem_filter_count      = 0u;
    dem_filter_next       = 0u;
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        /* Without a monitor FDC callback the contribution is zero. */
        const sint8 counter      = (Dem_Events[event].increment != 0u) ? Dem_Fdc(event) : 0;
        dem_filter_fdc[event]    = counter;
        dem_filter_status[event] = dem_monitors[event].status & DEM_STATUS_MASK;
        dem_filter_match[event]  = (Dem_Events[event].dtc != 0u) && (!with_fdc || ((counter > 0) && (counter < 127))) &&
            ((mask == 0u) || ((dem_filter_status[event] & supported) != 0u));
        if (dem_filter_match[event])
        {
            ++dem_filter_count;
        }
    }
    dem_filter_valid = TRUE;
}

static DEM_SEC_CODE Std_ReturnType
Dem_NextFiltered(uint8 client, uint32 *dtc, uint8 *status, sint8 *fdc, boolean with_fdc)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(client);
    if (error == 0u)
    {
        if ((dtc == NULL_PTR) || (with_fdc ? (fdc == NULL_PTR) : (status == NULL_PTR)))
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if (dem_filter_valid && (!with_fdc || dem_filter_with_fdc))
        {
            while ((dem_filter_next < DEM_EVENT_COUNT) && !dem_filter_match[dem_filter_next])
            {
                ++dem_filter_next;
            }
            if (dem_filter_next < DEM_EVENT_COUNT)
            {
                *dtc = Dem_Events[dem_filter_next].dtc;
                if (with_fdc)
                {
                    *fdc = dem_filter_fdc[dem_filter_next];
                }
                else
                {
                    *status = dem_filter_status[dem_filter_next];
                }
                ++dem_filter_next;
                result = E_OK;
            }
            else
            {
                result = DEM_NO_SUCH_ELEMENT;
            }
        }
        else
        {
            error = DEM_E_WRONG_CONDITION;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(with_fdc ? DEM_API_GET_NEXT_FDC : DEM_API_GET_NEXT, error, result);
}

static DEM_SEC_CODE boolean
Dem_KnownDtc(uint32 dtc)
{
    boolean found = dtc == DEM_DTC_GROUP_ALL_DTCS;
    for (uint16 event = 0u; (event < DEM_EVENT_COUNT) && !found; ++event)
    {
        found = Dem_Events[event].dtc == dtc;
    }
    return (dtc != 0u) && found;
}

static DEM_SEC_CODE void
Dem_ResetSelection(void)
{
    dem_clear = DEM_CLEAR_QUEUED;
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        if (Dem_IsSelected(event))
        {
            const Dem_MonitorType before = dem_monitors[event];
            dem_monitors[event] = (Dem_MonitorType){.status = DEM_INITIAL_STATUS, .monitor = DEM_MONITOR_STATUS_TNCTOC};
            Dem_EraseHistory(event);
            Dem_Encode(dem_immediate, event);
            Dem_RequestInit(event, DEM_INIT_MONITOR_CLEAR);
            Dem_Notify(event, before);
        }
    }
}

static DEM_SEC_CODE Std_ReturnType
Dem_Setting(uint8 api, uint8 client, boolean enabled)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckClient(client);
    if (error == 0u)
    {
        if (!dem_setting && enabled)
        {
            for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
            {
                Dem_RequestInit(event, DEM_INIT_MONITOR_REENABLED);
            }
        }
        dem_setting = enabled;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, (error == 0u) ? E_OK : E_NOT_OK);
}

static DEM_SEC_CODE uint8
Dem_CheckEvent(uint16 event, boolean output, boolean early)
{
    uint8 error = 0u;
    if ((dem_phase != DEM_INITIALIZED) && (!early || (dem_phase != DEM_PREINITIALIZED)))
    {
        error = DEM_E_UNINIT;
    }
    else if (event == DEM_EVENT_COUNT)
    {
        error = DEM_E_PARAM_DATA;
    }
    else if (!output)
    {
        error = DEM_E_PARAM_POINTER;
    }
    else
    {
        /* Valid event and destination. */
    }
    return error;
}

static DEM_SEC_CODE Std_ReturnType
Dem_Selection(uint8 api, uint8 client, uint8 *status)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8          error  = Dem_CheckClient(client);
    Std_ReturnType result = E_NOT_OK;
    if (error == 0u)
    {
        if (!dem_selected)
        {
            error  = DEM_E_WRONG_CONDITION;
            result = DEM_WRONG_DTC;
        }
        else if ((dem_clear == DEM_CLEAR_QUEUED) || (dem_clear == DEM_CLEAR_WRITING))
        {
            result = DEM_BUSY;
        }
        else if ((api == DEM_API_GET_DTC_STATUS) && (status == NULL_PTR))
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if ((api == DEM_API_GET_DTC_STATUS) && (dem_selection == E_OK))
        {
            /* Read under the same lock as the selection, excluding group selectors. */
            result = DEM_WRONG_DTC;
            for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
            {
                if (Dem_Events[event].dtc == dem_selected_dtc)
                {
                    *status = dem_monitors[event].status & DEM_STATUS_MASK;
                    result  = E_OK;
                }
            }
        }
        else
        {
            result = dem_selection;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, result);
}

static DEM_SEC_CODE Std_ReturnType
Dem_TargetFrame(uint8 client, uint8 api, uint8 record)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8          error  = Dem_CheckClient(client);
    Std_ReturnType result = E_NOT_OK;
    if (error == 0u)
    {
        if (!dem_selected)
        {
            error = DEM_E_WRONG_CONDITION;
        }
        else if ((dem_clear == DEM_CLEAR_QUEUED) || (dem_clear == DEM_CLEAR_WRITING))
        {
            result = DEM_BUSY;
        }
        else if (dem_selection != E_OK)
        {
            result = dem_selection;
        }
        else if (dem_selected_dtc == DEM_DTC_GROUP_ALL_DTCS)
        {
            result = DEM_WRONG_DTC;
        }
        else
        {
            for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
            {
                if (Dem_Events[event].dtc == dem_selected_dtc)
                {
                    if (api == DEM_API_FRAME_SELECT)
                    {
                        dem_frame.event  = event;
                        dem_frame.cursor = 0u;
                        dem_frame.record = record;
                        result           = E_OK;
                    }
                    else if ((dem_locked != DEM_EVENT_COUNT) && (dem_locked != event))
                    {
                        error = DEM_E_WRONG_CONDITION;
                    }
                    else
                    {
                        if (dem_locked == DEM_EVENT_COUNT)
                        {
                            Dem_Protect(event);
                            dem_locked = event;
                        }
                        result = E_OK;
                    }
                }
            }
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, result);
}

static DEM_SEC_CODE Std_ReturnType
Dem_ReadFrame(uint8 client, uint8 api, uint32 *total, uint8 *data, uint16 *capacity)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8          error  = Dem_CheckClient(client);
    Std_ReturnType result = E_NOT_OK;
    if (error == 0u)
    {
        if (dem_frame.event == DEM_EVENT_COUNT)
        {
            error = DEM_E_WRONG_CONDITION;
        }
        else if ((api == DEM_API_FRAME_SIZE) ? (total == NULL_PTR) : ((data == NULL_PTR) || (capacity == NULL_PTR)))
        {
            error = DEM_E_PARAM_POINTER;
        }
        else
        {
            result = Dem_Frame(total, data, capacity);
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, result);
}

static DEM_SEC_CODE void
Dem_Reset(void)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
    {
        dem_monitors[event] = (Dem_MonitorType){.status = DEM_INITIAL_STATUS, .monitor = DEM_MONITOR_STATUS_TNCTOC};
        Dem_EraseHistory(event);
        dem_order[event] = (Dem_OrderType){0};
    }

    for (uint16 cycle = 0u; cycle < DEM_CYCLE_COUNT; ++cycle)
    {
        dem_cycle_active[cycle]    = TRUE;
        dem_restart_pending[cycle] = FALSE;
    }
    const uint16 condition_count = DEM_CONDITION_COUNT;
    for (uint16 condition = 0u; condition < condition_count; ++condition)
    {
        dem_conditions[condition] = Dem_Conditions[condition].initial;
    }
    dem_sequence      = 65535u; /* PreInit reports follow all possible restored ranks. */
    dem_setting       = TRUE;
    dem_dirty_online  = FALSE;
    dem_write.active  = FALSE;
    dem_selected      = FALSE;
    dem_clear         = DEM_CLEAR_IDLE;
    dem_filter_valid  = FALSE;
    dem_locked        = DEM_EVENT_COUNT;
    dem_frame.event   = DEM_EVENT_COUNT;
    dem_records.valid = FALSE;
    dem_phase         = DEM_PREINITIALIZED;
}

static DEM_SEC_CODE void
Dem_StartWrite(void)
{
    SchM_Enter_Dem_DEM_STATE();
    const boolean clearing = dem_clear == DEM_CLEAR_QUEUED;
    const boolean dirty    = dem_dirty_online;
    if (clearing || dirty)
    {
        for (uint32 byte = 0u; byte < DEM_IMAGE_SIZE; ++byte)
        {
            dem_write.payload[byte] = dem_immediate[byte];
        }
        Dem_SaveOrder(dem_write.payload);
        dem_dirty_online = FALSE;
    }
    SchM_Exit_Dem_DEM_STATE();
    if (clearing || dirty)
    {
        const Std_ReturnType result = NvM_WriteBlock(DEM_NVM_BLOCK_ID, dem_write.payload);
        SchM_Enter_Dem_DEM_STATE();
        if (result == E_OK)
        {
            dem_write.active = TRUE;
            if (clearing)
            {
                dem_clear = DEM_CLEAR_WRITING;
            }
        }
        else if (clearing)
        {
            dem_clear = DEM_CLEAR_ERROR;
        }
        else
        {
            /* SWS_Dem_00579: consume this write, preserving any newer publication. */
        }
        SchM_Exit_Dem_DEM_STATE();
    }
}

static DEM_SEC_CODE void
Dem_FinishWrite(void)
{
    NvM_RequestResultType result;
    if ((NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result) == E_OK) && (result != NVM_REQ_PENDING))
    {
        const boolean saved = (result == NVM_REQ_OK) && (Dem_CommitNvStore() == E_OK);
        SchM_Enter_Dem_DEM_STATE();
        if (dem_clear == DEM_CLEAR_WRITING)
        {
            dem_clear = saved ? DEM_CLEAR_OK : DEM_CLEAR_ERROR;
        }
        dem_write.active = FALSE;
        SchM_Exit_Dem_DEM_STATE();
    }
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
DEM_SEC_CODE Std_ReturnType
Dem_SetFreezeFrameRecordFilter(uint8 ClientId, Dem_DTCFormatType DTCFormat)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        dem_records.valid = DTCFormat == DEM_DTC_FORMAT_UDS;
        if (dem_records.valid)
        {
            dem_records.count = 0u;
            dem_records.next  = 0u;
            Dem_FilterRecords();
        }
        else
        {
            error = DEM_E_PARAM_DATA;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_FRAME_FILTER, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNumberOfFreezeFrameRecords(uint8 ClientId, uint16 *NumberOfFilteredRecords)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        if (NumberOfFilteredRecords == NULL_PTR)
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if (!dem_records.valid)
        {
            error = DEM_E_WRONG_CONDITION;
        }
        else
        {
            *NumberOfFilteredRecords = dem_records.count;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_FRAME_COUNT, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNextFilteredRecord(uint8 ClientId, uint32 *DTC, uint8 *RecordNumber)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        if ((DTC == NULL_PTR) || (RecordNumber == NULL_PTR))
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if (!dem_records.valid)
        {
            error = DEM_E_WRONG_CONDITION;
        }
        else if (dem_records.next < dem_records.count)
        {
            *DTC          = Dem_Events[dem_records.events[dem_records.next]].dtc;
            *RecordNumber = dem_records.numbers[dem_records.next];
            ++dem_records.next;
            result = E_OK;
        }
        else
        {
            result = DEM_NO_SUCH_ELEMENT;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_FRAME_NEXT, error, result);
}

static DEM_SEC_CODE Std_ReturnType
Dem_ReadEventData(uint8 api, Dem_EventIdType id, uint8 record, uint16 did, uint8 *data, uint16 *size)
{
    const uint16   event  = Dem_FindEvent(id);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, (data != NULL_PTR) && (size != NULL_PTR), FALSE);
    if (error == 0u)
    {
        if (api == DEM_API_EXTENDED)
        {
            /* No extended records are configured. ISO 14229 reserves the other numbers. */
            if ((record > 0u) && (record <= 0xefu))
            {
                result = DEM_NO_SUCH_ELEMENT;
            }
        }
        else if ((record != 0xffu) && !dem_monitors[event].sampling)
        {
            result = Dem_ReadDid(event, record, did, data, size);
        }
        else
        {
            /* The requested data cannot be accessed. */
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetEventFreezeFrameDataEx(
    Dem_EventIdType EventId,
    uint8           RecordNumber,
    uint16          DataId,
    uint8          *DestBuffer,
    uint16         *BufSize)
{
    return Dem_ReadEventData(DEM_API_FRAME_DATA, EventId, RecordNumber, DataId, DestBuffer, BufSize);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetEventExtendedDataRecordEx(Dem_EventIdType EventId, uint8 RecordNumber, uint8 *DestBuffer, uint16 *BufSize)
{
    return Dem_ReadEventData(DEM_API_EXTENDED, EventId, RecordNumber, 0u, DestBuffer, BufSize);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCSelectionResult(uint8 ClientId)
{
    return Dem_Selection(DEM_API_SELECTION, ClientId, NULL_PTR);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCSelectionResultForClearDTC(uint8 ClientId)
{
    return Dem_Selection(DEM_API_CLEAR_SELECTION, ClientId, NULL_PTR);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetStatusOfDTC(uint8 ClientId, uint8 *DTCStatus)
{
    return Dem_Selection(DEM_API_GET_DTC_STATUS, ClientId, DTCStatus);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetMonitorStatus(Dem_EventIdType EventID, Dem_MonitorStatusType *MonitorStatus)
{
    const uint16 event = Dem_FindEvent(EventID);
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, MonitorStatus != NULL_PTR, FALSE);
    if (error == 0u)
    {
        *MonitorStatus = dem_monitors[event].monitor;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_MONITOR, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCOfEvent(Dem_EventIdType EventId, Dem_DTCFormatType DTCFormat, uint32 *DTCOfEvent)
{
    const uint16   event  = Dem_FindEvent(EventId);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, DTCOfEvent != NULL_PTR, FALSE);
    if (error == 0u)
    {
        if ((DTCFormat == DEM_DTC_FORMAT_UDS) && (Dem_Events[event].dtc != 0u))
        {
            *DTCOfEvent = Dem_Events[event].dtc;
            result      = E_OK;
        }
        else
        {
            result = DEM_E_NO_DTC_AVAILABLE;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_DTC, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetFaultDetectionCounter(Dem_EventIdType EventId, sint8 *FaultDetectionCounter)
{
    const uint16   event  = Dem_FindEvent(EventId);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, FaultDetectionCounter != NULL_PTR, FALSE);
    if (error == 0u)
    {
        if (Dem_Events[event].increment == 0u)
        {
            result = DEM_E_NO_FDC_AVAILABLE;
        }
        else
        {
            *FaultDetectionCounter = Dem_Fdc(event);
            result                 = E_OK;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_FDC, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDebouncingOfEvent(Dem_EventIdType EventId, Dem_DebouncingStateType *DebouncingState)
{
    const uint16 event = Dem_FindEvent(EventId);
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, DebouncingState != NULL_PTR, FALSE);
    if (error == 0u)
    {
        const sint8 fdc  = Dem_Fdc(event);
        uint8       bits = 0u;
        if ((fdc == 127) || (fdc == (-128)))
        {
            bits = DEM_TEST_COMPLETE;
            if (fdc == 127)
            {
                bits |= DEM_FINALLY_DEFECTIVE;
            }
            if (Dem_Enabled(event))
            {
                bits |= DEM_DTR_UPDATE;
            }
        }
        else if (fdc > 0)
        {
            bits = DEM_TEMPORARILY_DEFECTIVE;
        }
        else if (fdc < 0)
        {
            bits = DEM_TEMPORARILY_HEALED;
        }
        else
        {
            /* No qualification yet. */
        }
        *DebouncingState = bits;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_DEBOUNCING, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_ResetEventDebounceStatus(Dem_EventIdType EventId, Dem_DebounceResetStatusType DebounceResetStatus)
{
    const uint16 event = Dem_FindEvent(EventId);
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckEvent(event, TRUE, TRUE);
    if (error == 0u)
    {
        if (DebounceResetStatus == DEM_DEBOUNCE_STATUS_RESET)
        {
            dem_monitors[event].counter = 0;
        }
        else if (DebounceResetStatus != DEM_DEBOUNCE_STATUS_FREEZE)
        {
            error = DEM_E_PARAM_DATA;
        }
        else
        {
            /* A frozen counter resumes on the next accepted report. */
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_RESET_DEBOUNCE, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_ResetEventStatus(Dem_EventIdType EventId)
{
    const uint16   event  = Dem_FindEvent(EventId);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, TRUE, TRUE);
    if ((error == 0u) && (dem_monitors[event].pending == 0u) &&
        ((dem_monitors[event].status & DEM_UDS_STATUS_TNCTOC) != 0u))
    {
        dem_monitors[event].reset   = TRUE;
        dem_monitors[event].counter = 0;
        result                      = E_OK;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_RESET_EVENT, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_ResetMonitorStatus(Dem_EventIdType EventId)
{
    const uint16   event  = Dem_FindEvent(EventId);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(event, TRUE, FALSE);
    if ((error == 0u) && ((dem_monitors[event].monitor & DEM_MONITOR_STATUS_TNCTOC) != 0u))
    {
        const Dem_MonitorType before = dem_monitors[event];
        dem_monitors[event].monitor  = DEM_MONITOR_STATUS_TNCTOC;
        dem_monitors[event].counter  = 0;
        Dem_Notify(event, before);
        result = E_OK;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_RESET_MONITOR, error, result);
}

DEM_SEC_CODE void
Dem_PreInit(void)
{
    SchM_Enter_Dem_DEM_STATE();
    Dem_Reset();
    SchM_Exit_Dem_DEM_STATE();
}

DEM_SEC_CODE void
Dem_Init(const Dem_ConfigType *ConfigPtr)
{
    uint8 error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (ConfigPtr != NULL_PTR)
    {
        error = DEM_E_WRONG_CONFIGURATION;
    }
    else if ((dem_phase != DEM_PREINITIALIZED) && (dem_phase != DEM_STOPPED))
    {
        error = DEM_E_UNINIT;
    }
    else
    {
        if (dem_phase == DEM_STOPPED)
        {
            Dem_Reset();
        }
        SchM_Exit_Dem_DEM_STATE();
        NvM_RequestResultType block;
        const boolean         valid = (NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &block) == E_OK) && (block == NVM_REQ_OK);
        SchM_Enter_Dem_DEM_STATE();
        for (uint32 byte = 0u; byte < DEM_IMAGE_SIZE; ++byte)
        {
            dem_immediate[byte] = valid ? Dem_NvRam[byte] : 0u;
        }
        if (valid)
        {
            for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
            {
                const uint32           offset  = (uint32)event * 2u;
                Dem_MonitorType *const monitor = &dem_monitors[event];
                Dem_RestoreHistory(event);
                Dem_RestoreEntry(event);
                monitor->status =
                    DEM_UDS_STATUS_TNCTOC | ((Dem_NvRam[offset] & DEM_STORED_MASK) ^ DEM_UDS_STATUS_TNCSLC);
                monitor->failed_cycles = Dem_NvRam[offset + 1u];
            }
        }
        /* Early reports are queued and qualify against restored history only now. */
        dem_phase = DEM_INITIALIZED;
        Dem_Flush();
    }
    SchM_Exit_Dem_DEM_STATE();
    DEM_INIT_FIM(error);
    (void)Dem_Report(DEM_API_INIT, error, E_OK);
}

DEM_SEC_CODE void
Dem_Shutdown(void)
{
    uint8 error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase == DEM_INITIALIZED)
    {
        /* The ECU owner has drained outstanding NvM transfers. The final WriteAll
         * supersedes queued clears and any unpublished online snapshot. */
        Dem_ProcessRestarts();
        Dem_Flush();
        dem_clear        = DEM_CLEAR_IDLE;
        dem_selected     = FALSE;
        dem_write.active = FALSE;
        dem_dirty_online = FALSE;
        for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
        {
            Dem_Encode(Dem_NvRam, event);
        }
        Dem_SaveOrder(Dem_NvRam);
        dem_phase = DEM_STOPPED;
    }
    else
    {
        error = DEM_E_UNINIT;
    }
    SchM_Exit_Dem_DEM_STATE();
    (void)Dem_Report(DEM_API_SHUTDOWN, error, E_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_SetEventStatus(Dem_EventIdType EventId, Dem_EventStatusType EventStatus)
{
    const uint16   event  = Dem_FindEvent(EventId);
    uint8          error  = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();

    if (dem_phase == DEM_COLD)
    {
        error = DEM_E_UNINIT;
    }
    else if (dem_phase == DEM_STOPPED)
    {
        /* Reports after shutdown are ignored until reinitialization. */
    }
    else if ((event == DEM_EVENT_COUNT) || (EventStatus > DEM_EVENT_STATUS_PREFAILED))
    {
        error = DEM_E_PARAM_DATA;
    }
    else if ((Dem_Events[event].increment == 0u) && (EventStatus >= DEM_EVENT_STATUS_PREPASSED))
    {
        error = DEM_E_WRONG_CONFIGURATION;
    }
    else if (Dem_Accepts(event))
    {
        const Dem_MonitorType before = dem_monitors[event];
        result                       = Dem_ProcessReport(event, EventStatus);
        Dem_Notify(event, before);
    }
    else
    {
        /* A disabled monitor report leaves the event unchanged. */
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_EVENT_STATUS, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetEventUdsStatus(Dem_EventIdType EventId, Dem_UdsStatusByteType *UdsStatusByte)
{
    const uint16 event = Dem_FindEvent(EventId);
    uint8        error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase != DEM_INITIALIZED)
    {
        error = DEM_E_UNINIT;
    }
    else if (event == DEM_EVENT_COUNT)
    {
        error = DEM_E_PARAM_DATA;
    }
    else if (UdsStatusByte == NULL_PTR)
    {
        error = DEM_E_PARAM_POINTER;
    }
    else
    {
        *UdsStatusByte = dem_monitors[event].status;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_EVENT_STATUS, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_SetOperationCycleState(uint8 OperationCycleId, Dem_OperationCycleStateType CycleState)
{
    return Dem_ChangeCycle(DEM_API_SET_CYCLE_STATE, OperationCycleId, CycleState, FALSE);
}

DEM_SEC_CODE Std_ReturnType
Dem_RestartOperationCycle(uint8 OperationCycleId)
{
    return Dem_ChangeCycle(DEM_API_RESTART_CYCLE, OperationCycleId, DEM_CYCLE_STATE_START, TRUE);
}

DEM_SEC_CODE Std_ReturnType
Dem_SetEnableCondition(uint8 EnableConditionId, boolean ConditionFulfilled)
{
    const uint16 condition_count = DEM_CONDITION_COUNT;
    uint16       condition       = 0u;
    uint8        error           = 0u;
    while ((condition < condition_count) && (Dem_Conditions[condition].id != EnableConditionId))
    {
        ++condition;
    }
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase != DEM_INITIALIZED)
    {
        error = DEM_E_UNINIT;
    }
    else if (condition == condition_count)
    {
        error = DEM_E_PARAM_DATA;
    }
    else
    {
        const boolean changed     = !dem_conditions[condition] && ConditionFulfilled;
        dem_conditions[condition] = ConditionFulfilled;
        if (changed)
        {
            for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
            {
                if (Dem_ConditionsFulfilled(event, condition))
                {
                    Dem_RequestInit(event, DEM_INIT_MONITOR_REENABLED);
                }
            }
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_ENABLE_CONDITION, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_SetDTCFilter(
    uint8               ClientId,
    uint8               DTCStatusMask,
    Dem_DTCFormatType   DTCFormat,
    Dem_DTCOriginType   DTCOrigin,
    boolean             FilterWithSeverity,
    Dem_DTCSeverityType DTCSeverityMask,
    boolean             FilterForFaultDetectionCounter)
{
    (void)DTCSeverityMask;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        dem_filter_valid = FALSE;
        if ((DTCFormat != DEM_DTC_FORMAT_UDS) || (DTCOrigin != DEM_DTC_ORIGIN_PRIMARY_MEMORY) || FilterWithSeverity)
        {
            error = DEM_E_WRONG_CONFIGURATION;
        }
        else
        {
            Dem_SnapshotFilter(DTCStatusMask, FilterForFaultDetectionCounter);
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_FILTER, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNumberOfFilteredDTC(uint8 ClientId, uint16 *NumberOfFilteredDTC)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        if (NumberOfFilteredDTC == NULL_PTR)
        {
            error = DEM_E_PARAM_POINTER;
        }
        else if (dem_filter_valid)
        {
            *NumberOfFilteredDTC = dem_filter_count;
            result               = E_OK;
        }
        else
        {
            error = DEM_E_WRONG_CONDITION;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_COUNT, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNextFilteredDTC(uint8 ClientId, uint32 *DTC, uint8 *DTCStatus)
{
    return Dem_NextFiltered(ClientId, DTC, DTCStatus, NULL_PTR, FALSE);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNextFilteredDTCAndFDC(uint8 ClientId, uint32 *DTC, sint8 *DTCFaultDetectionCounter)
{
    return Dem_NextFiltered(ClientId, DTC, NULL_PTR, DTCFaultDetectionCounter, TRUE);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetEventMemoryOverflow(uint8 ClientId, Dem_DTCOriginType DTCOrigin, boolean *OverflowIndication)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckMemory(ClientId, DTCOrigin, OverflowIndication != NULL_PTR);
    if (error == 0u)
    {
        /* Configuration reserves one slot for every distinct DTC. */
        *OverflowIndication = FALSE;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_MEMORY_OVERFLOW, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNumberOfEventMemoryEntries(uint8 ClientId, Dem_DTCOriginType DTCOrigin, uint8 *NumberOfEventMemoryEntries)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckMemory(ClientId, DTCOrigin, NumberOfEventMemoryEntries != NULL_PTR);
    if (error == 0u)
    {
        uint8 count = 0u;
        /* DEM_TRIGGER_ON_CONFIRMED allocates until clear or aging. */
        for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event)
        {
            if ((Dem_Events[event].dtc != 0u) && ((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u))
            {
                ++count;
            }
        }
        *NumberOfEventMemoryEntries = count;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_MEMORY_COUNT, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Dem_DTCTranslationFormatType
Dem_GetTranslationType(uint8 ClientId)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckClient(ClientId);
    SchM_Exit_Dem_DEM_STATE();
    (void)Dem_Report(DEM_API_TRANSLATION, error, E_OK);
    return DEM_DTC_TRANSLATION_ISO14229_1;
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCSeverityAvailabilityMask(uint8 ClientId, Dem_DTCSeverityType *DTCSeverityMask)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        if (DTCSeverityMask == NULL_PTR)
        {
            error = DEM_E_PARAM_POINTER;
        }
        else
        {
            *DTCSeverityMask = 0u;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SEVERITY_MASK, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCStatusAvailabilityMask(uint8 ClientId, Dem_UdsStatusByteType *DTCStatusMask, Dem_DTCOriginType DTCOrigin)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckMemory(ClientId, DTCOrigin, DTCStatusMask != NULL_PTR);
    if (error == 0u)
    {
        *DTCStatusMask = DEM_STATUS_MASK;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_STATUS_MASK, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_SelectDTC(uint8 ClientId, uint32 DTC, Dem_DTCFormatType DTCFormat, Dem_DTCOriginType DTCOrigin)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u)
    {
        if ((dem_clear == DEM_CLEAR_QUEUED) || (dem_clear == DEM_CLEAR_WRITING))
        {
            result = DEM_BUSY;
        }
        else
        {
            dem_clear        = DEM_CLEAR_IDLE;
            dem_selected     = TRUE;
            dem_frame.event  = DEM_EVENT_COUNT;
            dem_selected_dtc = DTC;
            dem_selection    = E_OK;
            if ((DTCFormat != DEM_DTC_FORMAT_UDS) || (DTC > DEM_DTC_GROUP_ALL_DTCS))
            {
                error         = DEM_E_PARAM_DATA;
                dem_selection = DEM_WRONG_DTC;
            }
            else if (DTCOrigin != DEM_DTC_ORIGIN_PRIMARY_MEMORY)
            {
                dem_selection = DEM_WRONG_DTCORIGIN;
            }
            else if (!Dem_KnownDtc(DTC))
            {
                dem_selection = DEM_WRONG_DTC;
            }
            else
            {
                /* Ready for a dependent request. */
            }
            result = (error == 0u) ? E_OK : E_NOT_OK;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SELECT_DTC, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_DisableDTCRecordUpdate(uint8 ClientId)
{
    return Dem_TargetFrame(ClientId, DEM_API_LOCK, 0u);
}

DEM_SEC_CODE Std_ReturnType
Dem_EnableDTCRecordUpdate(uint8 ClientId)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if ((error == 0u) && !dem_selected)
    {
        error = DEM_E_WRONG_CONDITION;
    }
    if (error == 0u)
    {
        dem_locked = DEM_EVENT_COUNT;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_UNLOCK, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_SelectFreezeFrameData(uint8 ClientId, uint8 RecordNumber)
{
    return Dem_TargetFrame(ClientId, DEM_API_FRAME_SELECT, RecordNumber);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetSizeOfFreezeFrameSelection(uint8 ClientId, uint32 *SizeOfFreezeFrame)
{
    return Dem_ReadFrame(ClientId, DEM_API_FRAME_SIZE, SizeOfFreezeFrame, NULL_PTR, NULL_PTR);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetNextFreezeFrameData(uint8 ClientId, uint8 *DestBuffer, uint16 *BufSize)
{
    return Dem_ReadFrame(ClientId, DEM_API_FRAME_READ, NULL_PTR, DestBuffer, BufSize);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetEventAvailable(Dem_EventIdType EventId, boolean *AvailableStatus)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckEvent(Dem_FindEvent(EventId), AvailableStatus != NULL_PTR, FALSE);
    if (error == 0u)
    {
        *AvailableStatus = TRUE;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_AVAILABLE, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_GetDTCByOccurrenceTime(uint8 ClientId, Dem_DTCRequestType DTCRequest, uint32 *DTC)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8          error  = Dem_CheckClient(ClientId);
    Std_ReturnType result = DEM_NO_SUCH_ELEMENT;
    if ((error == 0u) && (DTC == NULL_PTR))
    {
        error = DEM_E_PARAM_POINTER;
    }
    if ((error == 0u) && ((DTCRequest < DEM_FIRST_FAILED_DTC) || (DTCRequest > DEM_MOST_REC_DET_CONFIRMED_DTC)))
    {
        error = DEM_E_PARAM_DATA;
    }
    if (error == 0u)
    {
        const boolean earliest = (DTCRequest == DEM_FIRST_FAILED_DTC) || (DTCRequest == DEM_FIRST_DET_CONFIRMED_DTC);
        uint64        best     = 0u;
        for (uint16 i = 0u; i < DEM_EVENT_COUNT; ++i)
        {
            const Dem_MonitorType *const state = &dem_monitors[i];
            uint64                       order = state->confirmed;
            if (DTCRequest == DEM_FIRST_FAILED_DTC)
            {
                order = state->first;
            }
            else if (DTCRequest == DEM_MOST_RECENT_FAILED_DTC)
            {
                order = state->recent;
            }
            else
            {
                /* Confirmation is independent of subsequent test-failed edges. */
            }
            if ((Dem_Events[i].dtc != 0u) && ((state->status & DEM_UDS_STATUS_CDTC) != 0u) && (order != 0u) &&
                ((best == 0u) || (earliest ? (order < best) : (order > best))))
            {
                best   = order;
                *DTC   = Dem_Events[i].dtc;
                result = E_OK;
            }
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_OCCURRENCE, error, (error == 0u) ? result : E_NOT_OK);
}

DEM_SEC_CODE Std_ReturnType
Dem_ClearDTC(uint8 ClientId)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if ((error == 0u) && !dem_selected)
    {
        error = DEM_E_WRONG_CONDITION;
    }
    if (error == 0u)
    {
        result = dem_selection;
    }
    if (result == E_OK)
    {
        switch (dem_clear)
        {
            case DEM_CLEAR_IDLE:
                if ((dem_locked < DEM_EVENT_COUNT) && Dem_IsSelected(dem_locked))
                {
                    result = DEM_BUSY;
                    break;
                }
                dem_frame.event = DEM_EVENT_COUNT;
                Dem_ResetSelection();
                result = DEM_PENDING;
                break;
            case DEM_CLEAR_OK:
            case DEM_CLEAR_ERROR:
                result    = (dem_clear == DEM_CLEAR_OK) ? E_OK : DEM_CLEAR_MEMORY_ERROR;
                dem_clear = DEM_CLEAR_IDLE;
                break;
            default:
                result = DEM_PENDING;
                break;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_CLEAR, error, result);
}

DEM_SEC_CODE Std_ReturnType
Dem_DisableDTCSetting(uint8 ClientId)
{
    return Dem_Setting(DEM_API_DISABLE_SETTING, ClientId, FALSE);
}

DEM_SEC_CODE Std_ReturnType
Dem_EnableDTCSetting(uint8 ClientId)
{
    return Dem_Setting(DEM_API_ENABLE_SETTING, ClientId, TRUE);
}

DEM_SEC_CODE void
Dem_MainFunction(void)
{
    SchM_Enter_Dem_DEM_STATE();
    const boolean initialized = dem_phase == DEM_INITIALIZED;
    if (initialized)
    {
        Dem_ProcessRestarts();
        Dem_Flush();
    }
    const boolean active = dem_write.active;
    SchM_Exit_Dem_DEM_STATE();
    if (initialized)
    {
        if (active)
        {
            Dem_FinishWrite();
        }
        else
        {
            Dem_StartWrite();
        }
    }
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
