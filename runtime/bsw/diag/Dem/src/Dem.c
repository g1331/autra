/** @file Diagnostic monitor state, UDS DTC queries and asynchronous NvM storage.
 * DEM_STATE protects monitor, operation-cycle and DTC state.
 */

/* === Includes =========================================================== */
#include "Dem.h"
#include "Dem_Cfg.h"
#include "Dem_Dcm.h"
#include "NvM.h"
#include "Det.h"
#include "SchM_Dem.h"

/* === Version Checks ===================================================== */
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

/* === Private Macros ===================================================== */
#define DEM_API_INIT                 0x02u
#define DEM_API_SHUTDOWN             0x03u
#define DEM_API_SET_EVENT_STATUS     0x04u
#define DEM_API_RESTART_CYCLE        0x08u
#define DEM_API_GET_EVENT_STATUS     0xB6u
#define DEM_API_SET_FILTER           0x13u
#define DEM_API_GET_STATUS_MASK      0x16u
#define DEM_API_GET_COUNT            0x17u
#define DEM_API_GET_NEXT             0x18u
#define DEM_API_CLEAR                0x23u
#define DEM_API_DISABLE_SETTING      0x24u
#define DEM_API_ENABLE_SETTING       0x25u
#define DEM_API_SET_ENABLE_CONDITION 0x39u
#define DEM_API_MAIN_FUNCTION        0x55u
#define DEM_API_SELECT_DTC           0xB7u
#define DEM_API_SET_CYCLE_STATE      0xF0u

#define DEM_E_WRONG_CONFIGURATION 0x10u
#define DEM_E_PARAM_POINTER       0x11u
#define DEM_E_PARAM_DATA          0x12u
#define DEM_E_UNINIT              0x20u

#define DEM_INITIAL_STATUS (DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TNCTOC)
#define DEM_STORED_MASK \
    (DEM_UDS_STATUS_PDTC | DEM_UDS_STATUS_CDTC | DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TFSLC)

/* === Private Types ====================================================== */
typedef enum { DEM_STOPPED, DEM_PREINITIALIZED, DEM_INITIALIZED } Dem_PhaseType;
typedef enum {
    DEM_CLEAR_IDLE,
    DEM_CLEAR_QUEUED,
    DEM_CLEAR_WRITING,
    DEM_CLEAR_OK,
    DEM_CLEAR_ERROR
} Dem_ClearStateType;
typedef struct {
    sint16 counter;      /**< Saturated between the configured debounce thresholds. */
    uint8 failed_cycles; /**< Cycles with a qualified failure since the last clear. */
    Dem_UdsStatusByteType status;
} Dem_MonitorType;

typedef struct {
    uint8 payload[DEM_IMAGE_SIZE]; /**< Immutable for NvM while the write is active. */
    boolean active;                /**< TRUE from NvM admission through completion. */
} Dem_WriteType;

/* === Private Data ======================================================= */
#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
static DEM_VAR_CLEARED Dem_MonitorType dem_monitors[DEM_EVENT_COUNT]; /**< State by event index. */
static DEM_VAR_CLEARED boolean dem_cycle_active[DEM_CYCLE_COUNT]; /**< Explicit running state. */
static DEM_VAR_CLEARED boolean
    dem_conditions[DEM_CONDITION_CAPACITY];     /**< TRUE allows reporting. */
static DEM_VAR_CLEARED Dem_PhaseType dem_phase; /**< Current lifecycle phase. */
static DEM_VAR_CLEARED boolean dem_setting;     /**< TRUE accepts status changes. */
static DEM_VAR_CLEARED uint8
    dem_immediate[DEM_IMAGE_SIZE]; /**< Bytes eligible for an online write. */

static DEM_VAR_CLEARED Dem_WriteType dem_write;  /**< Single outstanding NvM snapshot. */
static DEM_VAR_CLEARED boolean dem_dirty_online; /**< A new first confirmation requires a write. */
static DEM_VAR_CLEARED uint32 dem_selected_dtc;  /**< Zero until SelectDTC succeeds. */
static DEM_VAR_CLEARED Dem_ClearStateType dem_clear; /**< State of the client's current clear. */
static DEM_VAR_CLEARED boolean
    dem_filter_valid; /**< Snapshot has been taken for the configured client. */
static DEM_VAR_CLEARED uint16 dem_filter_next;  /**< Index of the next possible match. */
static DEM_VAR_CLEARED uint16 dem_filter_count; /**< Number of matching DTCs in the snapshot. */
static DEM_VAR_CLEARED uint8 dem_filter_status[DEM_EVENT_COUNT]; /**< Snapshot of UDS bytes. */
static DEM_VAR_CLEARED boolean
    dem_filter_match[DEM_EVENT_COUNT]; /**< Membership in that snapshot. */
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"

#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
/** DEM_STATE protects live records and counters, reset at PreInit. */
static DEM_VAR_CLEARED uint8 dem_history[DEM_HISTORY_SIZE];

#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dem.c -> Dem_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.c -> Dem_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE Std_ReturnType Dem_Report(uint8 api, uint8 error, Std_ReturnType result)
{
    if (error != 0u) {
        (void)Det_ReportError(DEM_MODULE_ID, 0u, api, error);
    }
    return result;
}

static DEM_CODE uint16 Dem_FindEvent(Dem_EventIdType id)
{
    uint16 event = 0u;
    while ((event < DEM_EVENT_COUNT) && (Dem_Events[event].id != id)) {
        ++event;
    }
    return event;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE uint32 Dem_AgeOffset(const Dem_HistoryConfigType *history)
{
    return (uint32)history->offset + ((uint32)history->size * history->count);
}

static DEM_CODE uint32 Dem_HistoryEnd(const Dem_HistoryConfigType *history)
{
    return Dem_AgeOffset(history) + ((history->threshold != 0u) ? 1u : 0u);
}

static DEM_CODE void Dem_EraseHistory(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const uint32 end = Dem_HistoryEnd(history);
    for (uint32 i = history->offset; i < end; ++i) {
        dem_history[i] = 0u;
    }
}

static DEM_CODE void Dem_SaveHistory(uint8 *image, uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const uint32 end = Dem_HistoryEnd(history);
    for (uint32 i = history->offset; i < end; ++i) {
        image[(DEM_EVENT_COUNT * 2u) + i] = dem_history[i];
    }
}

static DEM_CODE void Dem_RestoreHistory(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    const uint32 end = Dem_HistoryEnd(history);
    const uint32 offset = (uint32)event * 2u;
    const boolean restored = (Dem_NvRam[offset] & DEM_UDS_STATUS_CDTC) != 0u;
    for (uint32 i = history->offset; i < end; ++i) {
        const uint32 index = (DEM_EVENT_COUNT * 2u) + i;
        dem_immediate[index] = Dem_NvRam[index];
        if (restored) {
            dem_history[i] = Dem_NvRam[index];
        }
    }
    if (restored && (history->threshold != 0u) && (dem_monitors[event].failed_cycles != 0u)) {
        dem_history[Dem_AgeOffset(history)] = 0u;
        if (Dem_Events[event].policy == DEM_IMMEDIATE_AT_FIRST_OCCURRENCE) {
            dem_immediate[(DEM_EVENT_COUNT * 2u) + Dem_AgeOffset(history)] = 0u;
            dem_dirty_online = TRUE;
        }
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE void Dem_EraseHistory(uint16 event) { (void)event; }

static DEM_CODE void Dem_SaveHistory(uint8 *image, uint16 event)
{
    (void)image;
    (void)event;
}

static DEM_CODE void Dem_RestoreHistory(uint16 event) { (void)event; }

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

static DEM_CODE void Dem_Encode(uint8 *image, uint16 event)
{
    const uint32 offset = (uint32)event * 2u;
    image[offset] = (dem_monitors[event].status & DEM_STORED_MASK) ^ DEM_UDS_STATUS_TNCSLC;
    image[offset + 1u] = dem_monitors[event].failed_cycles;
    Dem_SaveHistory(image, event);
}

static DEM_CODE void Dem_Publish(uint16 event)
{
    if ((Dem_Events[event].policy == DEM_IMMEDIATE_AT_FIRST_OCCURRENCE) &&
        (dem_phase == DEM_INITIALIZED)) {
        Dem_Encode(dem_immediate, event);
        dem_dirty_online = TRUE;
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_HISTORY_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE void Dem_Age(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    Dem_MonitorType *const monitor = &dem_monitors[event];
    const uint8 status = monitor->status;
    if ((history->threshold != 0u) && ((status & DEM_UDS_STATUS_CDTC) != 0u) &&
        ((status & DEM_UDS_STATUS_TF) == 0u) &&
        (!history->tested || ((status & DEM_UDS_STATUS_TNCTOC) == 0u)) &&
        (!history->clean || ((status & DEM_UDS_STATUS_TFTOC) == 0u))) {
        const uint32 age = Dem_AgeOffset(history);
        if (dem_history[age] >= (history->threshold - 1u)) {
            monitor->status &= (uint8)~DEM_UDS_STATUS_CDTC;
            monitor->failed_cycles = 0u;
            Dem_EraseHistory(event);
        } else {
            ++dem_history[age];
        }
        Dem_Publish(event);
    }
}

static DEM_CODE void Dem_ResetAge(uint16 event)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    if (history->threshold != 0u) {
        const uint32 age = Dem_AgeOffset(history);
        if (dem_history[age] != 0u) {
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
static DEM_CODE void Dem_Age(uint16 event) { (void)event; }

static DEM_CODE void Dem_ResetAge(uint16 event) { (void)event; }

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

static DEM_CODE boolean Dem_Enabled(uint16 event)
{
    const Dem_EventConfigType *const config = &Dem_Events[event];
    boolean enabled = dem_setting && dem_cycle_active[config->cycle];
    for (uint16 i = 0u; (i < config->condition_count) && enabled; ++i) {
        const uint32 reference = config->condition_offset + i;
        if (reference < DEM_CONDITION_REF_CAPACITY) {
            const uint16 condition = Dem_EventConditionRefs[reference];
            enabled = (condition < DEM_CONDITION_CAPACITY) && dem_conditions[condition];
        } else {
            enabled = FALSE;
        }
    }
    return enabled;
}

static DEM_CODE boolean Dem_IsSelected(uint16 event)
{
    return (dem_selected_dtc == DEM_DTC_GROUP_ALL_DTCS) ||
        (Dem_Events[event].dtc == dem_selected_dtc);
}

static DEM_CODE boolean Dem_Accepts(uint16 event)
{
    return Dem_Enabled(event) &&
        !(((dem_clear == DEM_CLEAR_QUEUED) || (dem_clear == DEM_CLEAR_WRITING)) &&
          Dem_IsSelected(event));
}

static DEM_CODE void Dem_UpdateQualified(uint16 event, boolean failed)
{
    const Dem_EventConfigType *const config = &Dem_Events[event];
    Dem_MonitorType *const monitor = &dem_monitors[event];
    monitor->status &= (uint8) ~(DEM_UDS_STATUS_TNCSLC | DEM_UDS_STATUS_TNCTOC);
    if (failed) {
        if (((monitor->status & DEM_UDS_STATUS_TFTOC) == 0u) &&
            (monitor->failed_cycles < config->confirmation)) {
            ++monitor->failed_cycles;
        }
        monitor->status |=
            DEM_UDS_STATUS_TF | DEM_UDS_STATUS_TFTOC | DEM_UDS_STATUS_PDTC | DEM_UDS_STATUS_TFSLC;
        if ((monitor->failed_cycles == config->confirmation) &&
            ((monitor->status & DEM_UDS_STATUS_CDTC) == 0u)) {
            monitor->status |= DEM_UDS_STATUS_CDTC;
            Dem_Publish(event);
        }
        Dem_ResetAge(event);
    } else {
        monitor->status &= (uint8)~DEM_UDS_STATUS_TF;
    }
}

static DEM_CODE void Dem_Debounce(uint16 event, Dem_EventStatusType report)
{
    const Dem_EventConfigType *const config = &Dem_Events[event];
    Dem_MonitorType *const monitor = &dem_monitors[event];
    sint32 counter = monitor->counter;
    switch (report) {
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
    if (counter >= config->failed_threshold) {
        monitor->counter = config->failed_threshold;
        Dem_UpdateQualified(event, TRUE);
    } else if (counter <= config->passed_threshold) {
        monitor->counter = config->passed_threshold;
        Dem_UpdateQualified(event, FALSE);
    } else {
        monitor->counter = (sint16)counter;
    }
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#if (DEM_FRAME_SIZE > 0u)
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
/* Sample one complete DID set outside DEM_STATE. No partial values are published. */
static DEM_CODE boolean Dem_Sample(uint16 event, uint8 *frame)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    boolean valid = TRUE;
    uint32 pos = 2u;
    frame[1] = history->did_count;
    for (uint16 i = 0u; (i < history->did_count) && valid; ++i) {
        const Dem_DidType *const did = &history->dids[i];
        if ((pos + 2u + did->length) <= DEM_FRAME_SIZE) {
            frame[pos] = (uint8)(did->id / 256u);
            frame[pos + 1u] = (uint8)(did->id % 256u);
            valid = did->read(&frame[pos + 2u]) == E_OK;
            pos += (uint32)did->length + 2u;
        } else {
            valid = FALSE;
        }
    }
    return valid && (pos == history->size);
}

static DEM_CODE void Dem_Capture(uint16 event, const uint8 *frame)
{
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    uint32 pos = history->offset;
    for (uint16 i = 0u; i < history->count; ++i) {
        dem_history[pos] = history->numbers[i];
        for (uint32 byte = 1u; byte < history->size; ++byte) {
            dem_history[pos + byte] = frame[byte];
        }
        pos += history->size;
    }
}

static DEM_CODE Std_ReturnType Dem_ProcessReport(uint16 event, Dem_EventStatusType report)
{
    uint8 frame[DEM_FRAME_SIZE] = {0};
    Std_ReturnType result = E_OK;
    boolean sampled = FALSE;
    if (Dem_History[event].count != 0u) {
        const Dem_MonitorType *const monitor = &dem_monitors[event];
        const Dem_EventConfigType *const config = &Dem_Events[event];
        const boolean failing = (report == DEM_EVENT_STATUS_FAILED) ||
            ((report == DEM_EVENT_STATUS_PREFAILED) && (config->increment != 0u) &&
             (((sint32)monitor->counter + (sint32)config->increment) >= config->failed_threshold));
        if (failing && ((monitor->status & (DEM_UDS_STATUS_CDTC | DEM_UDS_STATUS_TFTOC)) == 0u) &&
            ((dem_phase == DEM_PREINITIALIZED) ||
             ((monitor->failed_cycles + 1u) >= config->confirmation))) {
            SchM_Exit_Dem_DEM_STATE();
            sampled = Dem_Sample(event, frame);
            SchM_Enter_Dem_DEM_STATE();
            if ((dem_phase == DEM_STOPPED) || !Dem_Accepts(event)) {
                result = E_NOT_OK;
            }
        }
    }
    if (result == E_OK) {
        const boolean unconfirmed = (dem_monitors[event].status & DEM_UDS_STATUS_CDTC) == 0u;
        Dem_Debounce(event, report);
        if (sampled && unconfirmed && ((dem_monitors[event].status & DEM_UDS_STATUS_TFTOC) != 0u)) {
            Dem_Capture(event, frame);
            if ((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u) {
                Dem_Publish(event);
            }
        }
    }
    return result;
}

static DEM_CODE Std_ReturnType
Dem_ReadRecords(uint16 event, uint8 record, uint8 *data, uint32 *length)
{
    Std_ReturnType result = (record == 0xffu) ? E_OK : DEM_WRONG_DTC;
    uint32 size = 1u;
    const Dem_HistoryConfigType *const history = &Dem_History[event];
    uint32 pos = history->offset;
    for (uint16 i = 0u; i < history->count; ++i) {
        if ((record == 0xffu) || (record == history->numbers[i])) {
            result = E_OK;
            if (((dem_monitors[event].status & DEM_UDS_STATUS_CDTC) != 0u) &&
                (dem_history[pos] == history->numbers[i])) {
                if ((size + history->size) <= *length) {
                    for (uint32 byte = 0u; byte < history->size; ++byte) {
                        data[size + byte] = dem_history[pos + byte];
                    }
                }
                size += history->size;
            }
        }
        pos += history->size;
    }
    if ((result == E_OK) && (size <= *length)) {
        data[0] = dem_monitors[event].status & DEM_STATUS_MASK;
    }
    *length = size;
    return result;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#else
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE Std_ReturnType Dem_ProcessReport(uint16 event, Dem_EventStatusType report)
{
    Dem_Debounce(event, report);
    return E_OK;
}

static DEM_CODE Std_ReturnType
Dem_ReadRecords(uint16 event, uint8 record, uint8 *data, uint32 *length)
{
    Std_ReturnType result = (record == 0xffu) ? E_OK : DEM_WRONG_DTC;
    uint32 size = 1u;
    if ((result == E_OK) && (size <= *length)) {
        data[0] = dem_monitors[event].status & DEM_STATUS_MASK;
    }
    *length = size;
    return result;
}

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
#endif
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
static DEM_CODE void Dem_FinishCycle(uint16 cycle)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
        if (Dem_Events[event].cycle == cycle) {
            Dem_MonitorType *const monitor = &dem_monitors[event];
            if ((monitor->status & (DEM_UDS_STATUS_TFTOC | DEM_UDS_STATUS_TNCTOC)) == 0u) {
                monitor->status &= (uint8)~DEM_UDS_STATUS_PDTC;
                if ((monitor->status & DEM_UDS_STATUS_CDTC) == 0u) {
                    monitor->failed_cycles = 0u;
                }
            }
            Dem_Age(event);
            monitor->status &= (uint8)~DEM_UDS_STATUS_TFTOC;
            monitor->status |= DEM_UDS_STATUS_TNCTOC;
            monitor->counter = 0;
        }
    }
}

static DEM_CODE Std_ReturnType
Dem_ChangeCycle(uint8 api, uint8 id, Dem_OperationCycleStateType state, boolean restart)
{
    uint8 error = 0u;
    uint16 cycle = 0u;
    while ((cycle < DEM_CYCLE_COUNT) && (Dem_Cycles[cycle] != id)) {
        ++cycle;
    }
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase != DEM_INITIALIZED) {
        error = DEM_E_UNINIT;
    } else if ((cycle == DEM_CYCLE_COUNT) || (state > DEM_CYCLE_STATE_END)) {
        error = DEM_E_PARAM_DATA;
    } else {
        if (dem_cycle_active[cycle] && (restart || (state == DEM_CYCLE_STATE_END))) {
            Dem_FinishCycle(cycle);
        }
        dem_cycle_active[cycle] = (state == DEM_CYCLE_STATE_START);
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, (error == 0u) ? E_OK : E_NOT_OK);
}

static DEM_CODE uint8 Dem_CheckClient(uint8 client)
{
    uint8 error = 0u;
    if (dem_phase != DEM_INITIALIZED) {
        error = DEM_E_UNINIT;
    } else if (client != DEM_CLIENT_ID) {
        error = DEM_E_WRONG_CONFIGURATION;
    } else {
        /* The configured Dcm client is active. */
    }
    return error;
}

static DEM_CODE void Dem_SnapshotFilter(uint8 mask)
{
    const uint8 supported = mask & DEM_STATUS_MASK;
    dem_filter_count = 0u;
    dem_filter_next = 0u;
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
        dem_filter_status[event] = dem_monitors[event].status & DEM_STATUS_MASK;
        dem_filter_match[event] = (Dem_Events[event].dtc != 0u) &&
            ((mask == 0u) || ((dem_filter_status[event] & supported) != 0u));
        if (dem_filter_match[event]) {
            ++dem_filter_count;
        }
    }
    dem_filter_valid = TRUE;
}

static DEM_CODE boolean Dem_KnownDtc(uint32 dtc)
{
    boolean found = dtc == DEM_DTC_GROUP_ALL_DTCS;
    for (uint16 event = 0u; (event < DEM_EVENT_COUNT) && !found; ++event) {
        found = Dem_Events[event].dtc == dtc;
    }
    return (dtc != 0u) && found;
}

static DEM_CODE void Dem_ResetSelection(void)
{
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
        if (Dem_IsSelected(event)) {
            dem_monitors[event] = (Dem_MonitorType){0, 0u, DEM_INITIAL_STATUS};
            Dem_EraseHistory(event);
            Dem_Encode(dem_immediate, event);
        }
    }
    dem_clear = DEM_CLEAR_QUEUED;
}

static DEM_CODE Std_ReturnType Dem_Setting(uint8 api, uint8 client, boolean enabled)
{
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckClient(client);
    if (error == 0u) {
        dem_setting = enabled;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(api, error, (error == 0u) ? E_OK : E_NOT_OK);
}

static DEM_CODE void Dem_StartWrite(void)
{
    SchM_Enter_Dem_DEM_STATE();
    const boolean clearing = dem_clear == DEM_CLEAR_QUEUED;
    const boolean dirty = dem_dirty_online;
    if (clearing || dirty) {
        for (uint32 byte = 0u; byte < DEM_IMAGE_SIZE; ++byte) {
            dem_write.payload[byte] = dem_immediate[byte];
        }
        dem_dirty_online = FALSE;
    }
    SchM_Exit_Dem_DEM_STATE();
    if (clearing || dirty) {
        const Std_ReturnType result = NvM_WriteBlock(DEM_NVM_BLOCK_ID, dem_write.payload);
        SchM_Enter_Dem_DEM_STATE();
        if (result == E_OK) {
            dem_write.active = TRUE;
            if (clearing) {
                dem_clear = DEM_CLEAR_WRITING;
            }
        } else {
            dem_dirty_online = dem_dirty_online || dirty;
        }
        SchM_Exit_Dem_DEM_STATE();
    }
}

static DEM_CODE void Dem_FinishWrite(void)
{
    NvM_RequestResultType result;
    if ((NvM_GetErrorStatus(DEM_NVM_BLOCK_ID, &result) == E_OK) && (result != NVM_REQ_PENDING)) {
        const boolean saved = (result == NVM_REQ_OK) && (Dem_CommitNvStore() == E_OK);
        SchM_Enter_Dem_DEM_STATE();
        if (dem_clear == DEM_CLEAR_WRITING) {
            dem_clear = saved ? DEM_CLEAR_OK : DEM_CLEAR_ERROR;
        }
        dem_write.active = FALSE;
        SchM_Exit_Dem_DEM_STATE();
    }
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
DEM_CODE void Dem_PreInit(void)
{
    SchM_Enter_Dem_DEM_STATE();
    for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
        dem_monitors[event] = (Dem_MonitorType){0, 0u, DEM_INITIAL_STATUS};
        Dem_EraseHistory(event);
    }

    for (uint16 cycle = 0u; cycle < DEM_CYCLE_COUNT; ++cycle) {
        dem_cycle_active[cycle] = TRUE;
    }
    const uint16 condition_count = DEM_CONDITION_COUNT;
    for (uint16 condition = 0u; condition < condition_count; ++condition) {
        dem_conditions[condition] = Dem_Conditions[condition].initial;
    }
    dem_setting = TRUE;
    dem_dirty_online = FALSE;
    dem_write.active = FALSE;
    dem_selected_dtc = 0u;
    dem_clear = DEM_CLEAR_IDLE;
    dem_filter_valid = FALSE;
    dem_phase = DEM_PREINITIALIZED;
    SchM_Exit_Dem_DEM_STATE();
}

DEM_CODE void Dem_Init(const Dem_ConfigType *ConfigPtr)
{
    uint8 error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (ConfigPtr != NULL_PTR) {
        error = DEM_E_WRONG_CONFIGURATION;
    } else if (dem_phase != DEM_PREINITIALIZED) {
        error = DEM_E_UNINIT;
    } else {
        for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
            const uint32 offset = (uint32)event * 2u;
            Dem_MonitorType *const monitor = &dem_monitors[event];
            Dem_RestoreHistory(event);
            monitor->status |= Dem_NvRam[offset] & DEM_STORED_MASK & (uint8)~DEM_UDS_STATUS_TNCSLC;
            if ((Dem_NvRam[offset] & DEM_UDS_STATUS_TNCSLC) != 0u) {
                monitor->status &= (uint8)~DEM_UDS_STATUS_TNCSLC;
            }
            const uint16 failures = (uint16)monitor->failed_cycles + (uint16)Dem_NvRam[offset + 1u];
            const uint8 threshold = Dem_Events[event].confirmation;
            monitor->failed_cycles = (failures < threshold) ? (uint8)failures : threshold;
            dem_immediate[offset] = Dem_NvRam[offset];
            dem_immediate[offset + 1u] = Dem_NvRam[offset + 1u];
            if ((monitor->failed_cycles == threshold) &&
                ((Dem_NvRam[offset] & DEM_UDS_STATUS_CDTC) == 0u)) {
                monitor->status |= DEM_UDS_STATUS_CDTC;
                if (Dem_Events[event].policy == DEM_IMMEDIATE_AT_FIRST_OCCURRENCE) {
                    Dem_Encode(dem_immediate, event);
                    dem_dirty_online = TRUE;
                }
            }
        }
        dem_phase = DEM_INITIALIZED;
    }
    SchM_Exit_Dem_DEM_STATE();
    (void)Dem_Report(DEM_API_INIT, error, E_OK);
}

DEM_CODE void Dem_Shutdown(void)
{
    uint8 error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase == DEM_INITIALIZED) {
        for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
            Dem_Encode(Dem_NvRam, event);
        }
        dem_phase = DEM_STOPPED;
    } else {
        error = DEM_E_UNINIT;
    }
    SchM_Exit_Dem_DEM_STATE();
    (void)Dem_Report(DEM_API_SHUTDOWN, error, E_OK);
}

DEM_CODE Std_ReturnType Dem_SetEventStatus(Dem_EventIdType EventId, Dem_EventStatusType EventStatus)
{
    const uint16 event = Dem_FindEvent(EventId);
    uint8 error = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();

    if (dem_phase == DEM_STOPPED) {
        error = DEM_E_UNINIT;
    } else if ((event == DEM_EVENT_COUNT) || (EventStatus > DEM_EVENT_STATUS_PREFAILED)) {
        error = DEM_E_PARAM_DATA;
    } else if ((Dem_Events[event].increment == 0u) && (EventStatus >= DEM_EVENT_STATUS_PREPASSED)) {
        error = DEM_E_WRONG_CONFIGURATION;
    } else if (Dem_Accepts(event)) {
        result = Dem_ProcessReport(event, EventStatus);
    } else {
        /* A disabled monitor report leaves the event unchanged. */
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_EVENT_STATUS, error, result);
}

DEM_CODE Std_ReturnType
Dem_GetEventUdsStatus(Dem_EventIdType EventId, Dem_UdsStatusByteType *UdsStatusByte)
{
    const uint16 event = Dem_FindEvent(EventId);
    uint8 error = 0u;
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase != DEM_INITIALIZED) {
        error = DEM_E_UNINIT;
    } else if (event == DEM_EVENT_COUNT) {
        error = DEM_E_PARAM_DATA;
    } else if (UdsStatusByte == NULL_PTR) {
        error = DEM_E_PARAM_POINTER;
    } else {
        *UdsStatusByte = dem_monitors[event].status;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_EVENT_STATUS, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_CODE Std_ReturnType
Dem_SetOperationCycleState(uint8 OperationCycleId, Dem_OperationCycleStateType CycleState)
{
    return Dem_ChangeCycle(DEM_API_SET_CYCLE_STATE, OperationCycleId, CycleState, FALSE);
}

DEM_CODE Std_ReturnType Dem_RestartOperationCycle(uint8 OperationCycleId)
{
    return Dem_ChangeCycle(DEM_API_RESTART_CYCLE, OperationCycleId, DEM_CYCLE_STATE_START, TRUE);
}

DEM_CODE Std_ReturnType Dem_SetEnableCondition(uint8 EnableConditionId, boolean ConditionFulfilled)
{
    const uint16 condition_count = DEM_CONDITION_COUNT;
    uint16 condition = 0u;
    uint8 error = 0u;
    while ((condition < condition_count) && (Dem_Conditions[condition].id != EnableConditionId)) {
        ++condition;
    }
    SchM_Enter_Dem_DEM_STATE();
    if (dem_phase != DEM_INITIALIZED) {
        error = DEM_E_UNINIT;
    } else if (condition == condition_count) {
        error = DEM_E_PARAM_DATA;
    } else {
        dem_conditions[condition] = ConditionFulfilled;
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_ENABLE_CONDITION, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_CODE Std_ReturnType Dem_SetDTCFilter(
    uint8 ClientId,
    uint8 DTCStatusMask,
    Dem_DTCFormatType DTCFormat,
    Dem_DTCOriginType DTCOrigin,
    boolean FilterWithSeverity,
    Dem_DTCSeverityType DTCSeverityMask,
    boolean FilterForFaultDetectionCounter)
{
    (void)DTCSeverityMask;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u) {
        if ((DTCFormat != DEM_DTC_FORMAT_UDS) || (DTCOrigin != DEM_DTC_ORIGIN_PRIMARY_MEMORY) ||
            FilterWithSeverity || FilterForFaultDetectionCounter) {
            error = DEM_E_WRONG_CONFIGURATION;
        } else {
            Dem_SnapshotFilter(DTCStatusMask);
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SET_FILTER, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_CODE Std_ReturnType Dem_GetNumberOfFilteredDTC(uint8 ClientId, uint16 *NumberOfFilteredDTC)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u) {
        if (NumberOfFilteredDTC == NULL_PTR) {
            error = DEM_E_PARAM_POINTER;
        } else if (dem_filter_valid) {
            *NumberOfFilteredDTC = dem_filter_count;
            result = E_OK;
        } else {
            /* The client has not selected a filter. */
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_COUNT, error, result);
}

DEM_CODE Std_ReturnType Dem_GetNextFilteredDTC(uint8 ClientId, uint32 *DTC, uint8 *DTCStatus)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u) {
        if ((DTC == NULL_PTR) || (DTCStatus == NULL_PTR)) {
            error = DEM_E_PARAM_POINTER;
        } else if (dem_filter_valid) {
            while ((dem_filter_next < DEM_EVENT_COUNT) && !dem_filter_match[dem_filter_next]) {
                ++dem_filter_next;
            }
            if (dem_filter_next < DEM_EVENT_COUNT) {
                *DTC = Dem_Events[dem_filter_next].dtc;
                *DTCStatus = dem_filter_status[dem_filter_next];
                ++dem_filter_next;
                result = E_OK;
            } else {
                result = DEM_NO_SUCH_ELEMENT;
            }
        } else {
            /* The client has not selected a filter. */
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_NEXT, error, result);
}

DEM_CODE Std_ReturnType Dem_GetDTCStatusAvailabilityMask(
    uint8 ClientId,
    Dem_UdsStatusByteType *DTCStatusMask,
    Dem_DTCOriginType DTCOrigin)
{
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u) {
        if (DTCStatusMask == NULL_PTR) {
            error = DEM_E_PARAM_POINTER;
        } else if (DTCOrigin != DEM_DTC_ORIGIN_PRIMARY_MEMORY) {
            error = DEM_E_WRONG_CONFIGURATION;
        } else {
            *DTCStatusMask = DEM_STATUS_MASK;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_GET_STATUS_MASK, error, (error == 0u) ? E_OK : E_NOT_OK);
}

DEM_CODE Std_ReturnType
Dem_SelectDTC(uint8 ClientId, uint32 DTC, Dem_DTCFormatType DTCFormat, Dem_DTCOriginType DTCOrigin)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    uint8 error = Dem_CheckClient(ClientId);
    if (error == 0u) {
        if (dem_clear != DEM_CLEAR_IDLE) {
            result = DEM_BUSY;
        } else if (DTCOrigin != DEM_DTC_ORIGIN_PRIMARY_MEMORY) {
            error = DEM_E_WRONG_CONFIGURATION;
            result = DEM_WRONG_DTCORIGIN;
        } else if ((DTCFormat != DEM_DTC_FORMAT_UDS) || (DTC > DEM_DTC_GROUP_ALL_DTCS)) {
            error = DEM_E_PARAM_DATA;
            result = DEM_WRONG_DTC;
        } else if (!Dem_KnownDtc(DTC)) {
            result = DEM_WRONG_DTC;
        } else {
            dem_selected_dtc = DTC;
            result = E_OK;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_SELECT_DTC, error, result);
}

DEM_CODE Std_ReturnType
Dem_ReadSnapshot(uint8 ClientId, uint32 DTC, uint8 Record, uint8 *Data, uint32 *Length)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckClient(ClientId);
    if ((error == 0u) && (Data != NULL_PTR) && (Length != NULL_PTR)) {
        result = DEM_WRONG_DTC;
        for (uint16 event = 0u; event < DEM_EVENT_COUNT; ++event) {
            if ((DTC != 0u) && (Dem_Events[event].dtc == DTC)) {
                result = Dem_ReadRecords(event, Record, Data, Length);
            }
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return result;
}

DEM_CODE Std_ReturnType Dem_ClearDTC(uint8 ClientId)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Dem_DEM_STATE();
    const uint8 error = Dem_CheckClient(ClientId);
    if ((error == 0u) && (dem_selected_dtc != 0u)) {
        switch (dem_clear) {
            case DEM_CLEAR_IDLE:
                Dem_ResetSelection();
                result = DEM_PENDING;
                break;
            case DEM_CLEAR_OK:
            case DEM_CLEAR_ERROR:
                result = (dem_clear == DEM_CLEAR_OK) ? E_OK : DEM_CLEAR_MEMORY_ERROR;
                dem_clear = DEM_CLEAR_IDLE;
                dem_selected_dtc = 0u;
                break;
            default:
                result = DEM_PENDING;
                break;
        }
    }
    SchM_Exit_Dem_DEM_STATE();
    return Dem_Report(DEM_API_CLEAR, error, result);
}

DEM_CODE Std_ReturnType Dem_DisableDTCSetting(uint8 ClientId)
{
    return Dem_Setting(DEM_API_DISABLE_SETTING, ClientId, FALSE);
}

DEM_CODE Std_ReturnType Dem_EnableDTCSetting(uint8 ClientId)
{
    return Dem_Setting(DEM_API_ENABLE_SETTING, ClientId, TRUE);
}

DEM_CODE void Dem_MainFunction(void)
{
    SchM_Enter_Dem_DEM_STATE();
    const boolean initialized = dem_phase == DEM_INITIALIZED;
    const boolean active = dem_write.active;
    SchM_Exit_Dem_DEM_STATE();
    if (initialized) {
        if (active) {
            Dem_FinishWrite();
        } else {
            Dem_StartWrite();
        }
    } else {
        (void)Dem_Report(DEM_API_MAIN_FUNCTION, DEM_E_UNINIT, E_NOT_OK);
    }
}
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"
