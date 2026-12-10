/** @file CAN controller communication modes and bus-off recovery for configured networks.
 * CANSM_STATE serializes recovery and mode transitions for each configured network.
 */

/* === Includes =========================================================== */
#include "CanSM.h"
#include "CanSM_Cfg.h"
#include "BswM_CanSM.h"
#include "ComM.h"
#include "Det.h"
#include "SchM_CanSM.h"

/* === Version Checks ===================================================== */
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

/* === Private Macros ===================================================== */
#define CANSM_SID_INIT           0x00u
#define CANSM_SID_REQUEST        0x02u
#define CANSM_SID_GET            0x03u
#define CANSM_SID_BUS_OFF        0x04u
#define CANSM_SID_MAIN           0x05u
#define CANSM_SID_INDICATION     0x07u
#define CANSM_SID_GET_BOR_COUNT  0x80u /**< Project-specific recovery observation API. */
#define CANSM_E_UNINIT           0x01u
#define CANSM_E_PARAM_POINTER    0x02u
#define CANSM_E_INVALID_NETWORK  0x03u
#define CANSM_E_PARAM_CONTROLLER 0x04u
#define CANSM_BUS_OFF_COUNT_MAX  255u

/* === Private Types ====================================================== */
typedef enum {
    CANSM_BOR_IDLE,  /**< No recovery in progress. */
    CANSM_BOR_WAIT,  /**< Tx blocked until the controller restarts and the L1/L2 delay expires. */
    CANSM_BOR_ENSURE /**< Tx enabled; checking that no new bus-off occurs. */
} CanSM_BorPhaseType;

typedef struct {
    ComM_ModeType requested;            /**< Latest accepted ComM request. */
    ComM_ModeType indicated;            /**< Mode last committed for ComM publication. */
    Can_ControllerStateType controller; /**< Last CanIf-confirmed controller mode. */
    uint32 mode_revision;               /**< Advances on each mode indication. */
    CanSM_BorPhaseType recovery;        /**< Applies while the network requests FULL. */
    uint32 remaining;                   /**< L1/L2 delay or TxEnsured, according to recovery. */
    uint8 bus_off_count;                /**< Saturates at 255 until successful recovery. */
    uint8 pending_bus_off;              /**< Indications still owed to the main-function owner. */
} CanSM_StateType;

/* === Private Data ======================================================= */
#define CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanSM_MemMap.h"
static CANSM_VAR_CLEARED const CanSM_ConfigType *sm_config; /**< Selected at startup. */
static CANSM_VAR_CLEARED CanSM_StateType
    sm_states[CANSM_NETWORK_CAPACITY]; /**< CANSM_STATE protects all fields; Init resets. */
#define CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanSM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanSM.c -> CanSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.c -> CanSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
static CANSM_CODE void CanSM_Report(uint8 service, uint8 error)
{
    if (error != 0u) {
        (void)Det_ReportError(CANSM_MODULE_ID, 0u, service, error);
    }
}

static CANSM_CODE uint16 CanSM_Network(uint8 handle, boolean controller, uint8 *error)
{
    uint16 slot = CANSM_NETWORK_CAPACITY;
    if (sm_config == NULL_PTR) {
        *error = CANSM_E_UNINIT;
    } else {
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i) {
            const CanSM_NetworkType *config = &sm_config->networks[i];
            if (handle == (controller ? config->controller : config->network)) {
                slot = i;
                break;
            }
        }
        if (slot == CANSM_NETWORK_CAPACITY) {
            *error = controller ? CANSM_E_PARAM_CONTROLLER : CANSM_E_INVALID_NETWORK;
        }
    }
    return slot;
}

static CANSM_CODE void CanSM_Notify(
    NetworkHandleType network,
    ComM_ModeType mode,
    boolean recovered)
{
    CanSM_BswMCurrentStateType bswm = CANSM_BSWM_NO_COMMUNICATION;
    if (mode == COMM_FULL_COMMUNICATION) {
        bswm = CANSM_BSWM_FULL_COMMUNICATION;
    } else if (mode == COMM_SILENT_COMMUNICATION) {
        bswm = CANSM_BSWM_SILENT_COMMUNICATION;
    } else {
        /* NO communication selects the initial state. */
    }
    if ((mode == COMM_FULL_COMMUNICATION) && !recovered) {
        ComM_BusSM_ModeIndication(network, mode);
        BswM_CanSM_CurrentState(network, bswm);
    } else {
        BswM_CanSM_CurrentState(network, bswm);
        ComM_BusSM_ModeIndication(network, mode);
    }
}

static CANSM_CODE void CanSM_ObserveFaults(
    const CanSM_NetworkType *config,
    uint8 count,
    boolean full_communication)
{
    if (full_communication) {
        BswM_CanSM_CurrentState(config->network, CANSM_BSWM_BUS_OFF);
        ComM_BusSM_ModeIndication(config->network, COMM_SILENT_COMMUNICATION);
    }
    if (config->report != NULL_PTR) {
        for (uint8 i = 0u; i < count; ++i) {
            (void)config->report(config->bus_off_event, DEM_EVENT_STATUS_PREFAILED);
        }
    }
}

static CANSM_CODE void CanSM_PublishMode(
    const CanSM_NetworkType *config,
    uint16 slot,
    ComM_ModeType mode)
{
    boolean changed = FALSE;
    boolean recovered = FALSE;
    SchM_Enter_CanSM_CANSM_STATE();
    CanSM_StateType *state = &sm_states[slot];
    if ((state->pending_bus_off == 0u) && (state->requested == mode) &&
        (state->indicated != mode)) {
        state->indicated = mode;
        if (mode == COMM_FULL_COMMUNICATION) {
            recovered = state->recovery == CANSM_BOR_WAIT;
            state->recovery = CANSM_BOR_ENSURE;
            state->remaining = config->tx_ensured_time;
        }
        changed = TRUE;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    if (changed) {
        CanSM_Notify(config->network, mode, recovered);
    }
}

static CANSM_CODE void CanSM_EnableTransmission(
    const CanSM_NetworkType *config,
    uint16 slot,
    const CanSM_StateType *state)
{
    CanIf_PduModeType mode;
    /* A controller can restart before the reported communication mode changes. */
    const boolean enable = (state->indicated != COMM_FULL_COMMUNICATION) ||
        ((CanIf_GetPduMode(config->controller, &mode) == E_OK) && (mode != CANIF_ONLINE));
    if (enable && (CanIf_SetPduMode(config->controller, CANIF_ONLINE) == E_OK)) {
        CanSM_PublishMode(config, slot, COMM_FULL_COMMUNICATION);
    }
}

static CANSM_CODE void CanSM_ApplyMode(
    const CanSM_NetworkType *config,
    uint16 slot,
    const CanSM_StateType *state)
{
    const uint8 controller = config->controller;
    if (state->requested == COMM_NO_COMMUNICATION) {
        if (state->controller == CAN_CS_SLEEP) {
            CanSM_PublishMode(config, slot, COMM_NO_COMMUNICATION);
        } else if (state->controller == CAN_CS_STOPPED) {
            (void)CanIf_SetControllerMode(controller, CAN_CS_SLEEP);
        } else {
            (void)CanIf_SetControllerMode(controller, CAN_CS_STOPPED);
        }
    } else if (state->controller != CAN_CS_STARTED) {
        const Can_ControllerStateType next =
            (state->controller == CAN_CS_SLEEP) ? CAN_CS_STOPPED : CAN_CS_STARTED;
        (void)CanIf_SetControllerMode(controller, next);
    } else if (state->requested == COMM_SILENT_COMMUNICATION) {
        if (CanIf_SetPduMode(controller, CANIF_TX_OFFLINE) == E_OK) {
            CanSM_PublishMode(config, slot, COMM_SILENT_COMMUNICATION);
        }
    } else if ((state->recovery != CANSM_BOR_WAIT) || (state->remaining == 0u)) {
        CanSM_EnableTransmission(config, slot, state);
    } else {
        /* The controller is restarted, but CanIf still suppresses transmission. */
    }
}

static CANSM_CODE uint8 CanSM_ClaimFaults(const CanSM_NetworkType *config, CanSM_StateType *state)
{
    const uint8 count = state->pending_bus_off;
    state->pending_bus_off = 0u;
    if ((count != 0u) && (state->requested == COMM_FULL_COMMUNICATION)) {
        const uint16 total = (uint16)state->bus_off_count + (uint16)count;
        state->bus_off_count =
            (total > CANSM_BUS_OFF_COUNT_MAX) ? CANSM_BUS_OFF_COUNT_MAX : (uint8)total;
        state->recovery = CANSM_BOR_WAIT;
        state->remaining =
            (state->bus_off_count < config->l2_threshold) ? config->l1_time : config->l2_time;
        state->indicated = COMM_SILENT_COMMUNICATION;
    }
    return count;
}

static CANSM_CODE void CanSM_RunNetwork(const CanSM_NetworkType *config, uint16 slot)
{
    boolean passed = FALSE;
    SchM_Enter_CanSM_CANSM_STATE();
    CanSM_StateType *state = &sm_states[slot];
    const uint8 faults = CanSM_ClaimFaults(config, state);
    if (state->requested != COMM_FULL_COMMUNICATION) {
        state->recovery = CANSM_BOR_IDLE;
        state->remaining = 0u;
    } else if (faults == 0u) {
        if (state->remaining != 0u) {
            --state->remaining;
        }
        if ((state->recovery == CANSM_BOR_ENSURE) && (state->remaining == 0u)) {
            state->recovery = CANSM_BOR_IDLE;
            state->bus_off_count = 0u;
            passed = TRUE;
        }
    } else {
        /* The configured L1/L2 time starts with this observed bus-off. */
    }
    const CanSM_StateType snapshot = *state;
    SchM_Exit_CanSM_CANSM_STATE();
    if (faults != 0u) {
        CanSM_ObserveFaults(config, faults, snapshot.requested == COMM_FULL_COMMUNICATION);
    }
    if (passed && (config->report != NULL_PTR)) {
        (void)config->report(config->bus_off_event, DEM_EVENT_STATUS_PASSED);
    }
    if ((snapshot.requested == COMM_FULL_COMMUNICATION) ||
        (snapshot.indicated != snapshot.requested) ||
        ((snapshot.controller != CAN_CS_SLEEP) && (snapshot.requested == COMM_NO_COMMUNICATION)) ||
        (faults != 0u) ||
        ((snapshot.requested == COMM_SILENT_COMMUNICATION) &&
         (snapshot.controller != CAN_CS_STARTED))) {
        CanSM_ApplyMode(config, slot, &snapshot);
    }
}
#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"
CANSM_CODE void CanSM_Init(const CanSM_ConfigType *ConfigPtr)
{
    if ((ConfigPtr == NULL_PTR) || (ConfigPtr->network_count != CANSM_NETWORK_CAPACITY)) {
        CanSM_Report(CANSM_SID_INIT, CANSM_E_PARAM_POINTER);
    } else {
        SchM_Enter_CanSM_CANSM_STATE();
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i) {
            sm_states[i] = (CanSM_StateType){.controller = CAN_CS_STOPPED};
        }
        sm_config = ConfigPtr;
        SchM_Exit_CanSM_CANSM_STATE();
    }
}

CANSM_CODE Std_ReturnType CanSM_RequestComMode(NetworkHandleType network, ComM_ModeType comm_mode)
{
    uint8 error = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, FALSE, &error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        if ((comm_mode == COMM_FULL_COMMUNICATION) || (comm_mode == COMM_NO_COMMUNICATION) ||
            ((comm_mode == COMM_SILENT_COMMUNICATION) &&
             (sm_states[slot].requested != COMM_NO_COMMUNICATION))) {
            sm_states[slot].requested = comm_mode;
            result = E_OK;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_REQUEST, error);
    return result;
}

CANSM_CODE Std_ReturnType
CanSM_GetCurrentComMode(NetworkHandleType network, ComM_ModeType *comm_mode_ptr)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, FALSE, &error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        if (comm_mode_ptr != NULL_PTR) {
            *comm_mode_ptr = sm_states[slot].indicated;
        } else {
            error = CANSM_E_PARAM_POINTER;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_GET, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

CANSM_CODE void CanSM_ControllerModeIndication(
    uint8 ControllerId,
    Can_ControllerStateType ControllerMode)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(ControllerId, TRUE, &error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        sm_states[slot].controller = ControllerMode;
        ++sm_states[slot].mode_revision;
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_INDICATION, error);
}

CANSM_CODE void CanSM_ControllerBusOff(uint8 ControllerId)
{
    uint8 error = 0u;
    uint32 revision = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(ControllerId, TRUE, &error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        CanSM_StateType *state = &sm_states[slot];
        revision = state->mode_revision;
        if (state->pending_bus_off < CANSM_BUS_OFF_COUNT_MAX) {
            ++state->pending_bus_off;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_BUS_OFF, error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        /* CanIf has already disabled transmission. A delayed bus-off indication
         * can arrive after restart, so resolve the actual mode without inventing
         * a STOPPED transition or replacing a concurrent mode indication. */
        Can_ControllerStateType actual;
        if (CanIf_GetControllerMode(ControllerId, &actual) == E_OK) {
            SchM_Enter_CanSM_CANSM_STATE();
            if (sm_states[slot].mode_revision == revision) {
                sm_states[slot].controller = actual;
            }
            SchM_Exit_CanSM_CANSM_STATE();
        }
    }
}

CANSM_CODE void CanSM_MainFunction(void)
{
    SchM_Enter_CanSM_CANSM_STATE();
    const CanSM_ConfigType *config = sm_config;
    SchM_Exit_CanSM_CANSM_STATE();
    if (config == NULL_PTR) {
        CanSM_Report(CANSM_SID_MAIN, CANSM_E_UNINIT);
    } else {
        for (uint16 i = 0u; i < CANSM_NETWORK_CAPACITY; ++i) {
            CanSM_RunNetwork(&config->networks[i], i);
        }
    }
}

CANSM_CODE Std_ReturnType CanSM_GetBusOffCount(NetworkHandleType network, uint8 *count)
{
    uint8 error = 0u;
    SchM_Enter_CanSM_CANSM_STATE();
    const uint16 slot = CanSM_Network(network, FALSE, &error);
    if (slot < CANSM_NETWORK_CAPACITY) {
        if (count != NULL_PTR) {
            *count = sm_states[slot].bus_off_count;
        } else {
            error = CANSM_E_PARAM_POINTER;
        }
    }
    SchM_Exit_CanSM_CANSM_STATE();
    CanSM_Report(CANSM_SID_GET_BOR_COUNT, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}
#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"
