/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanIf.c
 *  @module    CanIf  (BSW / Communication)
 *  @brief     Standard CanIf for configured CAN controllers and immutable
 *             routes.
 *  @details   CANIF_STATE protects controller modes and Tx ledgers; driver and
 *             upper-layer calls run outside it.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanIf.h"
#include "Can.h"
#include "Autra_CanHelpers.h"
#include "LSduR_CanIf.h"
#include "Bsw_ProfileConfig.h"
#include "Det.h"
#include "SchM_CanIf.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)
#error "CanIf.c -> Can.h: missing AUTOSAR release"
#elif (CAN_AR_RELEASE_MAJOR_VERSION != 4U) ||                    \
    ((CAN_AR_RELEASE_MINOR_VERSION != 10U) &&                    \
     !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&  \
       ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||  \
        (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \
       (CAN_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION)))
#error "CanIf.c -> Can.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "CanIf.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf.c -> Det.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LSDUR_AR_RELEASE_MAJOR_VERSION) || !defined(LSDUR_AR_RELEASE_MINOR_VERSION)
#error "CanIf.c -> LSduR_CanIf.h: missing AUTOSAR release"
#elif (LSDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (LSDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf.c -> LSduR_CanIf.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "CanIf.c -> SchM_CanIf.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf.c -> SchM_CanIf.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define CANIF_UINT32_MAX 0xffffffffu

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    Can_ControllerStateType mode;        /**< Latest indicated controller mode. */
    CanIf_PduModeType       pdu_mode;    /**< Channel-local admission mode. */
    uint32                  stops;       /**< Number of cancellations, preserved across Init. */
    uint32                  mode_writes; /**< PDU-mode revision. */
    uint32                  completions; /**< Detects a free controller slot while Can_Write settles. */
    boolean                 confirmed;   /**< At least one real Tx confirmation since STARTED. */
    boolean                 draining;    /**< One owner takes buffered frames outside CANIF_STATE. */
} CanIf_ControllerStateType;
typedef struct
{
    Can_PduType      pdu;           /**< Driver request. */
    Can_HwHandleType hoh;           /**< Driver transmit handle. */
    uint16           route;         /**< Ledger index, or CANIF_TX_CAPACITY when refused. */
    uint16           slot;          /**< Owner's controller state index. */
    uint32           lifetime;      /**< Configuration lifetime at admission. */
    uint32           stops;         /**< Owner's stop revision at admission. */
    uint32           completions;   /**< Owner's confirmation revision at admission. */
    uint32           mode_revision; /**< Reject buffering across a PDU mode transition. */
    uint8            frame_offset;  /**< Mapped byte offset captured at admission. */
    uint8            frame_length;  /**< Mapped frame length captured at admission. */
    uint8            errors[2];     /**< Runtime errors delivered outside CANIF_STATE. */
    boolean          simulated;     /**< Passive mode confirms without reserving the driver. */
    boolean          deferred;      /**< A buffered write already owns this PDU's driver admission. */
} CanIf_TxAdmissionType;

typedef struct
{
    uint32  revision;                       /**< Advances on every replacement and release. */
    uint16  route;                          /**< Index into the installed transmit table. */
    boolean occupied;                       /**< TRUE when this slot contains a pending L-PDU. */
    uint8   length;                         /**< Wire payload bytes in this slot. */
    uint8   frame[AUTRA_CAN_FD_MAX_LENGTH]; /**< Buffered physical payload held by CanIf. */
} CanIf_BufferSlotType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define CANIF_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanIf_MemMap.h"
/* CANIF_STATE protects every object below. Init and DeInit clear the configuration/controller state
 * and all Tx ledgers; generation and mode_writes advance instead of resetting, and stops is
 * preserved. */
static const CanIf_ConfigType *canif_configuration
    CANIF_SEC_VAR_CLEARED; /**< Init installs or clears; DeInit clears. */
/** Controller-local state, reset by Init and DeInit. */
static CanIf_ControllerStateType canif_controllers[CANIF_CONTROLLER_CAPACITY] CANIF_SEC_VAR_CLEARED;
/* Tx ledger per L-PDU. Driver calls run outside the area, so a request is
 * reserved before Can_Write and settled after it: `writing` counts reservations whose
 * Can_Write has not returned, `early` the confirmations that already answered one of
 * them, `accepted` settled requests awaiting their result, and `owed` E_NOT_OK results of
 * cancelled requests still to be delivered. A request gets exactly one result. */
/** Accepted requests per L-PDU; Init resets. */
static uint32 canif_accepted[CANIF_TX_CAPACITY] CANIF_SEC_VAR_CLEARED;
static uint32 owed[CANIF_TX_CAPACITY] CANIF_SEC_VAR_CLEARED;    /**< Cancelled results owed; Init resets. */
static uint8  writing[CANIF_TX_CAPACITY] CANIF_SEC_VAR_CLEARED; /**< Unsettled driver calls; Init resets. */
/** Confirmations before driver return; Init resets. */
static uint8 early[CANIF_TX_CAPACITY] CANIF_SEC_VAR_CLEARED;
/* Init/DeInit end every request silently; a stop cancels what was accepted before it;
 * every PDU mode write lets a check-then-set request detect a newer decision. */
static uint32 canif_generation CANIF_SEC_VAR_CLEARED; /**< Configuration lifetime; Init increments. */
/** Pending data. Init resets occupancy and advances the slot revision. */
static CanIf_BufferSlotType canif_pool[CANIF_TX_BUFFER_CAPACITY] CANIF_SEC_VAR_CLEARED;
#define CANIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanIf_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanIf.c -> CanIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf.c -> CanIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (CANIF_TRCV_COUNT > 0u)
#if (CANIF_DEV_ERROR_DETECT == STD_ON)
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
static CANIF_SEC_CODE void
CanIf_Prv_ReportTrcvError(uint8 service, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(CANIF_MODULE_ID, 0u, service, error);
    }
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#else
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
static CANIF_SEC_CODE void
CanIf_Prv_ReportTrcvError(uint8 service, uint8 error)
{
    (void)service;
    (void)error;
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#endif

#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"

static CANIF_SEC_CODE boolean
CanIf_Prv_CheckTrcv(uint8 id, uint8 service, uint8 parameter_error, CanIf_TransceiverType *binding)
{
    uint8 error = parameter_error;
    SchM_Enter_CanIf_CANIF_STATE();
    if (canif_configuration == NULL_PTR)
    {
        error = CANIF_E_UNINIT;
    }
    else if (id >= canif_configuration->transceiver_count)
    {
        error = CANIF_E_PARAM_TRCV;
    }
    else
    {
        *binding = canif_configuration->transceivers[id];
    }
    SchM_Exit_CanIf_CANIF_STATE();
    CanIf_Prv_ReportTrcvError(service, error);
    return error == 0u;
}

static CANIF_SEC_CODE uint8
CanIf_Prv_ModeError(CanTrcv_TrcvModeType mode)
{
    return ((mode == CANTRCV_TRCVMODE_NORMAL) || (mode == CANTRCV_TRCVMODE_STANDBY) || (mode == CANTRCV_TRCVMODE_SLEEP))
        ? 0u
        : CANIF_E_PARAM_TRCVMODE;
}

#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#endif

#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
static CANIF_SEC_CODE boolean
CanIf_Matches(const CanIf_RxPduConfigType *route, Can_IdType id)
{
    /* SWS_CANIF_00877: for a dual policy ignore only the FD bit. */
    return (route->can_id == id) || (route->accepts_fd && (route->can_id == (id & ~AUTRA_CAN_ID_FD_FLAG)));
}

static CANIF_SEC_CODE const CanIf_RxFilterType *
CanIf_Filter(const CanIf_ConfigType *config, PduIdType id)
{
    const CanIf_RxFilterType *result = NULL_PTR;
    for (uint16 i = 0u; i < config->filter_count; ++i)
    {
        if (config->filters[i].pdu == id)
        {
            result = &config->filters[i];
            break;
        }
    }
    return result;
}

static CANIF_SEC_CODE boolean
CanIf_Exact(const CanIf_RxFilterType *filter)
{
    return (filter == NULL_PTR) || (filter->kind == CANIF_RX_EXACT);
}

static CANIF_SEC_CODE boolean
CanIf_FilterMatches(const CanIf_RxPduConfigType *route, const CanIf_RxFilterType *filter, Can_IdType id)
{
    boolean matches;
    if (CanIf_Exact(filter))
    {
        matches = CanIf_Matches(route, id);
    }
    else
    {
        const Can_IdType bits          = id & AUTRA_CAN_ID_EXTENDED_MAX;
        const Can_IdType base          = route->can_id & AUTRA_CAN_ID_EXTENDED_MAX;
        const boolean    type_matches  = CanIf_Matches(route, (id & ~AUTRA_CAN_ID_EXTENDED_MAX) | base);
        const Can_IdType mask_result   = bits & filter->limit;
        const Can_IdType mask_expected = base & filter->limit;
        if (filter->kind == CANIF_RX_RANGE)
        {
            matches = type_matches && (base <= bits) && (bits <= filter->limit);
        }
        else
        {
            matches = type_matches && (mask_result == mask_expected);
        }
    }
    return matches;
}

static CANIF_SEC_CODE boolean
CanIf_ValidFilter(const CanIf_RxPduConfigType *route, const CanIf_RxFilterType *filter)
{
    boolean valid = TRUE;
    if (filter != NULL_PTR)
    {
        const Can_IdType max = ((route->can_id & AUTRA_CAN_ID_EXTENDED_FLAG) != 0u) ? AUTRA_CAN_ID_EXTENDED_MAX
                                                                                    : AUTRA_CAN_ID_STANDARD_MAX;
        valid                = (route->frame_length == 0u) && (route->upper_layer == CANIF_UL_LSDUR) &&
            ((filter->kind == CANIF_RX_EXACT) || ((filter->kind == CANIF_RX_MASK) && (filter->limit <= max)) ||
             ((filter->kind == CANIF_RX_RANGE) && (filter->limit <= max) &&
              (filter->limit >= (route->can_id & AUTRA_CAN_ID_EXTENDED_MAX))));
    }
    return valid;
}

static CANIF_SEC_CODE uint16
CanIf_Controller(const CanIf_ConfigType *config, uint8 id)
{
    uint16 result = CANIF_CONTROLLER_CAPACITY;
    if (config != NULL_PTR)
    {
        for (uint16 i = 0u; (i < CANIF_CONTROLLER_CAPACITY) && (i < config->controller_count); ++i)
        {
            if (config->controllers[i].controller == id)
            {
                result = i;
                break;
            }
        }
    }
    return result;
}

static CANIF_SEC_CODE boolean
CanIf_ValidMapping(uint8 offset, uint8 pdu_length, uint8 frame_length, uint8 maximum)
{
    const uint16 end = (uint16)offset + (uint16)pdu_length;
    boolean      valid;
    if (frame_length == 0u)
    {
        valid = (offset == 0u);
    }
    else
    {
        valid = (pdu_length != 0u) && (end <= frame_length) && (frame_length <= maximum);
    }
    return valid;
}

static CANIF_SEC_CODE boolean
CanIf_ValidRx(const CanIf_ConfigType *config)
{
    boolean valid = (boolean)TRUE;
    for (uint16 i = 0u; (i < config->receive_count) && valid; ++i)
    {
        const CanIf_RxPduConfigType *route   = &config->receive[i];
        const CanIf_RxFilterType    *filter  = CanIf_Filter(config, route->pdu);
        const boolean                fd_only = (route->can_id & AUTRA_CAN_ID_FD_FLAG) != 0u;
        const uint8 maximum = (fd_only || route->accepts_fd) ? AUTRA_CAN_FD_MAX_LENGTH : AUTRA_CAN_CLASSICAL_MAX_LENGTH;
        const boolean upper_supported = (route->upper_layer == CANIF_UL_LSDUR);
        valid = upper_supported && Autra_CanIsValidId(route->can_id) && CanIf_ValidFilter(route, filter) &&
            ((!fd_only) || (!route->accepts_fd)) && (route->minimum_length <= maximum) &&
            CanIf_ValidMapping(route->frame_offset, route->minimum_length, route->frame_length, maximum) &&
            (CanIf_Controller(config, route->controller) < CANIF_CONTROLLER_CAPACITY);
        for (uint16 j = 0u; (j < i) && valid; ++j)
        {
            const CanIf_RxPduConfigType *other        = &config->receive[j];
            const CanIf_RxFilterType    *other_filter = CanIf_Filter(config, other->pdu);
            valid                                     = (route->pdu != other->pdu) &&
                ((route->controller != other->controller) || (!CanIf_Exact(filter)) || (!CanIf_Exact(other_filter)) ||
                 ((!CanIf_Matches(route, other->can_id)) && (!CanIf_Matches(other, route->can_id))));
        }
    }
    return valid;
}

static CANIF_SEC_CODE boolean
CanIf_ValidTx(const CanIf_ConfigType *config)
{
    boolean valid = (boolean)TRUE;
    for (uint16 i = 0u; (i < config->transmit_count) && valid; ++i)
    {
        const CanIf_TxPduConfigType *route = &config->transmit[i];
        const uint8                  maximum =
            ((route->can_id & AUTRA_CAN_ID_FD_FLAG) != 0u) ? AUTRA_CAN_FD_MAX_LENGTH : AUTRA_CAN_CLASSICAL_MAX_LENGTH;
        valid = Autra_CanIsValidId(route->can_id) && (route->maximum_length != 0u) &&
            (route->maximum_length <= maximum) &&
            CanIf_ValidMapping(route->frame_offset, route->maximum_length, route->frame_length, maximum) &&
            (CanIf_Controller(config, route->controller) < CANIF_CONTROLLER_CAPACITY);
        for (uint16 j = 0u; (j < i) && valid; ++j)
        {
            valid = route->pdu != config->transmit[j].pdu;
        }
    }
    return valid;
}

static CANIF_SEC_CODE boolean
CanIf_ValidBuffers(const CanIf_ConfigType *config)
{
    boolean valid = (config->buffer_route_count <= config->transmit_count) &&
        ((config->buffer_route_count == 0u) || (config->buffer_routes != NULL_PTR));
    for (uint16 i = 0u; (i < config->buffer_route_count) && valid; ++i)
    {
        const CanIf_TxBufferRouteType *route = &config->buffer_routes[i];
        valid                                = (route->count > 0u) && (route->first < CANIF_TX_BUFFER_CAPACITY) &&
            (route->count <= (CANIF_TX_BUFFER_CAPACITY - route->first));
    }
    return valid;
}

static CANIF_SEC_CODE boolean
CanIf_Valid(const CanIf_ConfigType *config)
{
    boolean valid = (config != NULL_PTR) && (config->receive_count <= CANIF_RX_CAPACITY) &&
        (config->transmit_count <= CANIF_TX_CAPACITY) &&
        ((config->receive_count == 0u) || (config->receive != NULL_PTR)) &&
        ((config->transmit_count == 0u) || (config->transmit != NULL_PTR)) &&
        (config->filter_count <= config->receive_count) &&
        ((config->filter_count == 0u) || (config->filters != NULL_PTR)) && (config->controller_mode != NULL_PTR) &&
        (config->bus_off != NULL_PTR) && (config->controllers != NULL_PTR) && (config->controller_count != 0u) &&
        (config->controller_count <= CANIF_CONTROLLER_CAPACITY) &&
        ((config->transceiver_count == 0u) || (config->transceivers != NULL_PTR));
    /* The generated capacity may be zero. Reject excess entries before reading the table. */
    if (valid && (config->transceiver_count > CANIF_TRCV_COUNT))
    {
        valid = FALSE;
    }
    if (valid)
    {
        for (uint16 i = 0u; (i < config->controller_count) && valid; ++i)
        {
            const CanIf_ControllerConfigType *controller = &config->controllers[i];
            for (uint16 j = 0u; (j < i) && valid; ++j)
            {
                valid = (controller->controller != config->controllers[j].controller) &&
                    (controller->driver_controller != config->controllers[j].driver_controller);
            }
        }
        for (uint8 i = 0u; (i < config->transceiver_count) && valid; ++i)
        {
            const CanIf_TransceiverType *binding = &config->transceivers[i];
            valid                                = (binding->set_mode != NULL_PTR) && (binding->get_mode != NULL_PTR);
        }
        valid = valid && CanIf_ValidRx(config) && CanIf_ValidTx(config) && CanIf_ValidBuffers(config);
    }
    return valid;
}

/* Called inside the area: start a new lifetime with no request outstanding. */
static CANIF_SEC_CODE void
CanIf_Reset(void)
{
    uint16 i;
    ++canif_generation;
    for (i = 0u; i < CANIF_CONTROLLER_CAPACITY; ++i)
    {
        ++canif_controllers[i].mode_writes;
        canif_controllers[i].pdu_mode  = CANIF_OFFLINE;
        canif_controllers[i].mode      = CAN_CS_STOPPED;
        canif_controllers[i].confirmed = FALSE;
    }
    for (i = 0u; i < CANIF_TX_CAPACITY; ++i)
    {
        canif_accepted[i] = 0u;
        owed[i]           = 0u;
        writing[i]        = 0u;
        early[i]          = 0u;
    }
    for (uint32 slot = 0u; slot < CANIF_TX_BUFFER_CAPACITY; ++slot)
    {
        canif_pool[slot].occupied = FALSE;
        ++canif_pool[slot].revision;
    }
}

/* SWS_CANIF_00485: losing the Tx path clears pending L-PDUs for this controller. */
static CANIF_SEC_CODE void
CanIf_ClearBuffers(uint8 controller)
{
    for (uint32 i = 0u; i < CANIF_TX_BUFFER_CAPACITY; ++i)
    {
        CanIf_BufferSlotType *slot = &canif_pool[i];
        if (slot->occupied && (canif_configuration->transmit[slot->route].controller == controller))
        {
            slot->occupied = FALSE;
            ++slot->revision;
        }
    }
}

/* Called inside the area: the controller stopped, so every accepted request fails once
 * (SWS_CANIF_00739); requests still in Can_Write settle against the stop count. */
static CANIF_SEC_CODE void
CanIf_CancelAccepted(uint8 controller, CanIf_ControllerStateType *state)
{
    uint16 i;
    ++state->stops;
    CanIf_ClearBuffers(controller);
    for (i = 0u; (i < CANIF_TX_CAPACITY) && (i < canif_configuration->transmit_count); ++i)
    {
        if (canif_configuration->transmit[i].controller == controller)
        {
            owed[i] += canif_accepted[i];
            canif_accepted[i] = 0u;
        }
    }
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
static CANIF_SEC_CODE void
CanIf_NotifyTx(PduIdType id, Std_ReturnType result)
{
    LSduR_CanIfTxConfirmation(id, result);
}

static CANIF_SEC_CODE void
CanIf_NotifyRx(CanIf_UpperLayerType upper, PduIdType id, const PduInfoType *pdu)
{
    if (upper == CANIF_UL_LSDUR)
    {
        LSduR_CanIfRxIndication(id, pdu);
    }
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"

#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
/* Deliver owed E_NOT_OK results one claim at a time, outside the area. */
static CANIF_SEC_CODE void
CanIf_DeliverOwed(uint8 controller)
{
    uint8 more = 1u;
    while (more != 0u)
    {
        PduIdType id = 0u;
        more         = 0u;
        SchM_Enter_CanIf_CANIF_STATE();
        if (canif_configuration != NULL_PTR)
        {
            uint16 i;
            i = 0u;
            while ((i < CANIF_TX_CAPACITY) && (i < canif_configuration->transmit_count) && (more == 0u))
            {
                if ((owed[i] != 0u) && (canif_configuration->transmit[i].controller == controller))
                {
                    --owed[i];
                    id   = canif_configuration->transmit[i].pdu;
                    more = 1u;
                }
                ++i;
            }
        }
        SchM_Exit_CanIf_CANIF_STATE();
        if (more != 0u)
        {
            CanIf_NotifyTx(id, E_NOT_OK);
        }
    }
}

/* Called inside the area: the driver controller of a configured CanIf controller. */
static CANIF_SEC_CODE uint8
CanIf_Driver(uint8 ControllerId, uint8 *driver)
{
    uint8        valid = 0u;
    const uint16 index = CanIf_Controller(canif_configuration, ControllerId);
    if (index < CANIF_CONTROLLER_CAPACITY)
    {
        *driver = canif_configuration->controllers[index].driver_controller;
        valid   = 1u;
    }
    return valid;
}

/* Called under CANIF_STATE with an installed configuration and a valid route index. */
static CANIF_SEC_CODE void
CanIf_ReserveTx(CanIf_TxAdmissionType *request, uint16 index, const PduInfoType *info)
{
    const CanIf_TxPduConfigType *route = &canif_configuration->transmit[index];
    const uint16                 slot  = CanIf_Controller(canif_configuration, route->controller);
    if (slot < CANIF_CONTROLLER_CAPACITY)
    {
        const CanIf_ControllerStateType *state = &canif_controllers[slot];
        if (state->pdu_mode == CANIF_OFFLINE)
        {
            request->errors[0] = CANIF_E_STOPPED;
        }
        else if (state->pdu_mode == CANIF_TX_OFFLINE)
        {
            /* TX_OFFLINE rejects without CANIF_E_STOPPED (SWS_CANIF_00382, 00489). */
        }
        else if (
            (info->SduLength > AUTRA_CAN_FD_MAX_LENGTH) ||
            (((route->can_id & AUTRA_CAN_ID_FD_FLAG) == 0u) && (info->SduLength > AUTRA_CAN_CLASSICAL_MAX_LENGTH)))
        {
            request->errors[0] = CANIF_E_DATA_LENGTH_MISMATCH;
            request->errors[1] = CANIF_E_TXPDU_LENGTH_EXCEEDED;
        }
        else if (info->SduLength > route->maximum_length)
        {
            request->errors[0] = CANIF_E_TXPDU_LENGTH_EXCEEDED;
        }
        else if (state->pdu_mode == CANIF_TX_OFFLINE_ACTIVE)
        {
            request->simulated = TRUE;
        }
        else if (
            (state->mode == CAN_CS_STARTED) && (owed[index] == 0u) &&
            (canif_accepted[index] < (CANIF_UINT32_MAX - 255u)) && (writing[index] < 255u))
        {
            /* Keep a newer request behind any buffered write of the same PDU. */
            request->deferred = state->draining && (writing[index] != 0u);
            if (!request->deferred)
            {
                ++writing[index];
            }
            request->route         = index;
            request->slot          = slot;
            request->hoh           = route->hoh;
            request->pdu.length    = (uint8)info->SduLength;
            request->pdu.id        = route->can_id;
            request->pdu.sdu       = info->SduDataPtr;
            request->frame_offset  = route->frame_offset;
            request->frame_length  = route->frame_length;
            request->lifetime      = canif_generation;
            request->stops         = state->stops;
            request->completions   = state->completions;
            request->mode_revision = state->mode_writes;
        }
        else
        {
            /* Not started, or results of earlier requests are still owed. */
        }
    }
}

/* CANIF_STATE: settle the driver admission with any corresponding buffer update. */
static CANIF_SEC_CODE boolean
CanIf_SettleTx(const CanIf_TxAdmissionType *request, Std_ReturnType written)
{
    const uint16  index   = request->route;
    const boolean current = (request->lifetime == canif_generation);
    if (current)
    {
        --writing[index];
        if (written != E_OK)
        {
            /* Refused: no result follows, and no confirmation can answer it. */
            if (early[index] > writing[index])
            {
                early[index] = writing[index];
            }
        }
        else if (early[index] != 0u)
        {
            --early[index]; /* Its confirmation already arrived. */
        }
        else if (request->stops != canif_controllers[request->slot].stops)
        {
            ++owed[index]; /* Accepted by the driver, then cancelled by a stop. */
        }
        else
        {
            ++canif_accepted[index];
        }
    }
    return current;
}

static CANIF_SEC_CODE boolean
CanIf_StillOnline(const CanIf_TxAdmissionType *request)
{
    return (request->lifetime == canif_generation) && (request->stops == canif_controllers[request->slot].stops) &&
        (request->mode_revision == canif_controllers[request->slot].mode_writes) &&
        (canif_controllers[request->slot].pdu_mode == CANIF_ONLINE);
}

static CANIF_SEC_CODE CanIf_BufferSlotType *
CanIf_BufferSlot(const CanIf_TxAdmissionType *request)
{
    CanIf_BufferSlotType *selected = NULL_PTR;
    for (uint16 i = 0u; i < canif_configuration->buffer_route_count; ++i)
    {
        const CanIf_TxBufferRouteType *route = &canif_configuration->buffer_routes[i];
        if (route->pdu == request->pdu.swPduHandle)
        {
            for (uint32 j = route->first; (j < CANIF_TX_BUFFER_CAPACITY) && (j < (route->first + route->count)); ++j)
            {
                CanIf_BufferSlotType *slot = &canif_pool[j];
                if (slot->occupied && (slot->route == request->route))
                {
                    selected = slot; /* SWS_CANIF_00068: replace only the same pending L-PDU. */
                    break;
                }
                if ((!slot->occupied) && (selected == NULL_PTR))
                {
                    selected = slot;
                }
            }
            break;
        }
    }
    return selected;
}

static CANIF_SEC_CODE boolean
CanIf_SettleDirect(const CanIf_TxAdmissionType *request, Std_ReturnType written)
{
    boolean retry = FALSE;
    SchM_Enter_CanIf_CANIF_STATE();
    const boolean current = CanIf_SettleTx(request, written);
    if (current)
    {
        if (written == E_OK)
        {
            CanIf_BufferSlotType *const slot = CanIf_BufferSlot(request);
            if ((slot != NULL_PTR) && slot->occupied)
            {
                slot->occupied = FALSE;
                ++slot->revision;
            }
        }
        retry = (canif_controllers[request->slot].completions != request->completions);
    }
    SchM_Exit_CanIf_CANIF_STATE();
    return retry;
}

static CANIF_SEC_CODE Std_ReturnType
CanIf_Queue(const CanIf_TxAdmissionType *request, boolean *retry)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanIf_CANIF_STATE();
    if (CanIf_StillOnline(request))
    {
        CanIf_BufferSlotType *const slot = CanIf_BufferSlot(request);
        if (slot != NULL_PTR)
        {
            for (uint8 i = 0u; i < request->pdu.length; ++i)
            {
                slot->frame[i] = request->pdu.sdu[i];
            }
            slot->length   = request->pdu.length;
            slot->route    = request->route;
            slot->occupied = TRUE;
            ++slot->revision;
            *retry = (canif_controllers[request->slot].completions != request->completions);
            result = E_OK;
        }
    }
    SchM_Exit_CanIf_CANIF_STATE();
    return result;
}

/* CAN arbitration first compares the 11-bit base, then SRR/IDE and the suffix. */
static CANIF_SEC_CODE uint32
CanIf_ArbitrationKey(Can_IdType id)
{
    const uint32 bits = id & AUTRA_CAN_ID_EXTENDED_MAX;
    return ((id & AUTRA_CAN_ID_EXTENDED_FLAG) == 0u) ? (bits << 19u)
                                                     : ((bits & 0x1ffc0000u) << 1u) | 0x40000u | (bits & 0x3ffffu);
}

static CANIF_SEC_CODE CanIf_BufferSlotType *
CanIf_PendingBuffer(uint8 controller)
{
    CanIf_BufferSlotType *selected = NULL_PTR;
    uint32                priority = CANIF_UINT32_MAX;
    for (uint32 i = 0u; i < CANIF_TX_BUFFER_CAPACITY; ++i)
    {
        CanIf_BufferSlotType *slot = &canif_pool[i];
        if (slot->occupied && (writing[slot->route] == 0u))
        {
            const CanIf_TxPduConfigType *route = &canif_configuration->transmit[slot->route];
            const uint32                 key   = CanIf_ArbitrationKey(route->can_id);
            if ((route->controller == controller) && (key < priority))
            {
                priority = key;
                selected = slot;
            }
        }
    }
    return selected;
}

/* Snapshot the bytes while protected. Can_Write must run outside CANIF_STATE. */
static CANIF_SEC_CODE void
CanIf_ReserveBuffered(
    CanIf_TxAdmissionType      *request,
    const CanIf_BufferSlotType *buffer,
    uint16                      controller,
    uint8                       frame[AUTRA_CAN_FD_MAX_LENGTH])
{
    const uint16                           index = buffer->route;
    const CanIf_TxPduConfigType *const     route = &canif_configuration->transmit[index];
    const CanIf_ControllerStateType *const state = &canif_controllers[controller];
    ++writing[index];
    request->pdu           = (Can_PduType){route->pdu, buffer->length, route->can_id, frame};
    request->route         = index;
    request->slot          = controller;
    request->hoh           = route->hoh;
    request->lifetime      = canif_generation;
    request->stops         = state->stops;
    request->completions   = state->completions;
    request->mode_revision = state->mode_writes;
    for (uint8 i = 0u; i < buffer->length; ++i)
    {
        frame[i] = buffer->frame[i];
    }
}

/* CANIF_STATE: a producer may have replaced the slot while Can_Write ran. */
static CANIF_SEC_CODE boolean
CanIf_ReleaseBuffered(CanIf_BufferSlotType *buffer, uint32 revision)
{
    const boolean released = (buffer->revision == revision);
    if (released)
    {
        buffer->occupied = FALSE;
        ++buffer->revision;
    }
    return released;
}

/* Called with CANIF_STATE held, with one drain owner for this controller. */
static CANIF_SEC_CODE void
CanIf_DrainFrames(uint8 controller, uint16 index)
{
    CanIf_TxAdmissionType                  request = {0};
    uint8                                  frame[AUTRA_CAN_FD_MAX_LENGTH];
    boolean                                retry = TRUE;
    const CanIf_ControllerStateType *const state = &canif_controllers[index];
    for (uint32 i = 0u; (i < CANIF_TX_BUFFER_CAPACITY) && retry; ++i)
    {
        CanIf_BufferSlotType *buffer = (state->pdu_mode == CANIF_ONLINE) ? CanIf_PendingBuffer(controller) : NULL_PTR;
        if (buffer == NULL_PTR)
        {
            break;
        }
        const uint32 revision = buffer->revision;
        CanIf_ReserveBuffered(&request, buffer, index, frame);
        SchM_Exit_CanIf_CANIF_STATE();
        const Std_ReturnType result = Can_Write(request.hoh, &request.pdu);
        SchM_Enter_CanIf_CANIF_STATE();
        const boolean current = CanIf_SettleTx(&request, result);
        boolean       removed = FALSE;
        if (current && (result != CAN_BUSY))
        {
            removed = CanIf_ReleaseBuffered(buffer, revision);
        }
        retry = current && ((result == E_NOT_OK) || (state->completions != request.completions));
        if (removed && (result == E_NOT_OK))
        {
            SchM_Exit_CanIf_CANIF_STATE();
            CanIf_NotifyTx(request.pdu.swPduHandle, E_NOT_OK);
            SchM_Enter_CanIf_CANIF_STATE();
            retry = (request.lifetime == canif_generation);
        }
    }
}

static CANIF_SEC_CODE void
CanIf_Drain(uint8 controller)
{
    SchM_Enter_CanIf_CANIF_STATE();
    const uint16 index = CanIf_Controller(canif_configuration, controller);
    if ((index < CANIF_CONTROLLER_CAPACITY) && (!canif_controllers[index].draining) &&
        (canif_configuration->buffer_route_count > 0u))
    {
        canif_controllers[index].draining = TRUE;
        CanIf_DrainFrames(controller, index);
        canif_controllers[index].draining = FALSE;
    }
    SchM_Exit_CanIf_CANIF_STATE();
    CanIf_DeliverOwed(controller);
}

static CANIF_SEC_CODE uint8
CanIf_AdmitTx(CanIf_TxAdmissionType *request, const PduInfoType *info)
{
    uint8 controller = 0u;
    SchM_Enter_CanIf_CANIF_STATE();
    if ((canif_configuration != NULL_PTR) && (info != NULL_PTR) && (info->SduDataPtr != NULL_PTR))
    {
        for (uint16 i = 0u; (i < CANIF_TX_CAPACITY) && (i < canif_configuration->transmit_count); ++i)
        {
            const CanIf_TxPduConfigType *route = &canif_configuration->transmit[i];
            if (route->pdu == request->pdu.swPduHandle)
            {
                CanIf_ReserveTx(request, i, info);
                controller = route->controller;
                break;
            }
        }
    }
    SchM_Exit_CanIf_CANIF_STATE();
    return controller;
}

static CANIF_SEC_CODE void
CanIf_DeliverRx(
    const CanIf_RxPduConfigType *route,
    boolean                      metadata,
    const Can_HwType            *mailbox,
    const PduInfoType           *info)
{
    const uint8 minimum = (route->frame_length == 0u) ? route->minimum_length : route->frame_length;
    if ((info->SduLength < minimum) || (!Autra_CanIsWireLength(mailbox->CanId, info->SduLength)))
    {
        (void)Det_ReportRuntimeError(CANIF_MODULE_ID, 0u, CANIF_SID_RX_INDICATION, CANIF_E_INVALID_DATA_LENGTH);
    }
    else
    {
        PduInfoType logical = *info;
        if (route->frame_length != 0u)
        {
            logical.SduDataPtr = &info->SduDataPtr[route->frame_offset];
            logical.SduLength  = route->minimum_length;
        }
        /* CAN_ID_32 is a naturally aligned value in platform byte order. The
         * character-type view exposes its representation for this callback only. */
        Can_IdType can_id = mailbox->CanId;
        if (metadata)
        {
            logical.MetaDataPtr = (uint8 *)&can_id;
        }
        CanIf_NotifyRx(route->upper_layer, route->pdu, &logical);
    }
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"
/* An invalid set leaves CanIf uninitialized, never on a previous set (SWS_CANIF_00661). */
CANIF_SEC_CODE void
CanIf_Init(const CanIf_ConfigType *ConfigPtr)
{
    SchM_Enter_CanIf_CANIF_STATE();
    if (CanIf_Valid(ConfigPtr) == TRUE)
    {
        canif_configuration = ConfigPtr;
    }
    else
    {
        canif_configuration = NULL_PTR;
    }
    CanIf_Reset();
    SchM_Exit_CanIf_CANIF_STATE();
}

CANIF_SEC_CODE void
CanIf_DeInit(void)
{
    SchM_Enter_CanIf_CANIF_STATE();
    canif_configuration = NULL_PTR;
    CanIf_Reset();
    SchM_Exit_CanIf_CANIF_STATE();
}

CANIF_SEC_CODE CanIf_NotifStatusType
CanIf_GetTxConfirmationState(uint8 ControllerId)
{
    SchM_Enter_CanIf_CANIF_STATE();
    const uint16  slot      = CanIf_Controller(canif_configuration, ControllerId);
    const boolean confirmed = (slot < CANIF_CONTROLLER_CAPACITY) && canif_controllers[slot].confirmed;
    SchM_Exit_CanIf_CANIF_STATE();
    return confirmed ? CANIF_TX_RX_NOTIFICATION : CANIF_NO_NOTIFICATION;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_SetBaudrate(uint8 ControllerId, uint16 BaudRateConfigID)
{
    uint8 driver = 0u;
    SchM_Enter_CanIf_CANIF_STATE();
    const uint8 valid = CanIf_Driver(ControllerId, &driver);
    SchM_Exit_CanIf_CANIF_STATE();
    return (valid != 0u) ? Can_SetBaudrate(driver, BaudRateConfigID) : E_NOT_OK;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_SetControllerMode(uint8 ControllerId, Can_ControllerStateType ControllerMode)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          driver = 0u;
    uint8          valid;
    uint32         decision = 0u;
    SchM_Enter_CanIf_CANIF_STATE();
    valid             = CanIf_Driver(ControllerId, &driver);
    const uint16 slot = CanIf_Controller(canif_configuration, ControllerId);
    if (slot < CANIF_CONTROLLER_CAPACITY)
    {
        decision = canif_controllers[slot].mode_writes;
    }
    SchM_Exit_CanIf_CANIF_STATE();
    if (valid != 0u)
    {
        result = Can_SetControllerMode(driver, ControllerMode);
    }
    if ((result == E_OK) && (slot < CANIF_CONTROLLER_CAPACITY))
    {
        SchM_Enter_CanIf_CANIF_STATE();
        /* A PDU mode decided while the driver call ran is newer than this one. */
        CanIf_ControllerStateType *state = &canif_controllers[slot];
        if (decision == state->mode_writes)
        {
            if (ControllerMode == CAN_CS_STOPPED)
            {
                state->pdu_mode = CANIF_TX_OFFLINE;
                ++state->mode_writes;
            }
            else if (ControllerMode == CAN_CS_SLEEP)
            {
                state->pdu_mode = CANIF_OFFLINE;
                ++state->mode_writes;
            }
            else
            {
                /* STARTED leaves the PDU mode to its completion. */
            }
        }
        SchM_Exit_CanIf_CANIF_STATE();
    }
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_GetControllerMode(uint8 ControllerId, Can_ControllerStateType *ControllerModePtr)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          driver = 0u;
    uint8          valid;
    SchM_Enter_CanIf_CANIF_STATE();
    valid = CanIf_Driver(ControllerId, &driver);
    SchM_Exit_CanIf_CANIF_STATE();
    if ((valid != 0u) && (ControllerModePtr != NULL_PTR))
    {
        result = Can_GetControllerMode(driver, ControllerModePtr);
    }
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          driver = 0u;
    uint8          valid;
    SchM_Enter_CanIf_CANIF_STATE();
    valid = CanIf_Driver(ControllerId, &driver);
    SchM_Exit_CanIf_CANIF_STATE();
    if ((valid != 0u) && (ErrorStatePtr != NULL_PTR))
    {
        result = Can_GetControllerErrorState(driver, ErrorStatePtr);
    }
    return result;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
CANIF_SEC_CODE Std_ReturnType
CanIf_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          driver = 0u;
    uint8          valid;
    SchM_Enter_CanIf_CANIF_STATE();
    valid = CanIf_Driver(ControllerId, &driver);
    SchM_Exit_CanIf_CANIF_STATE();
    if ((valid != 0u) && (RxErrorCounterPtr != NULL_PTR))
    {
        result = Can_GetControllerRxErrorCounter(driver, RxErrorCounterPtr);
    }
    return result;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
CANIF_SEC_CODE Std_ReturnType
CanIf_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          driver = 0u;
    uint8          valid;
    SchM_Enter_CanIf_CANIF_STATE();
    valid = CanIf_Driver(ControllerId, &driver);
    SchM_Exit_CanIf_CANIF_STATE();
    if ((valid != 0u) && (TxErrorCounterPtr != NULL_PTR))
    {
        result = Can_GetControllerTxErrorCounter(driver, TxErrorCounterPtr);
    }
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_SetPduMode(uint8 ControllerId, CanIf_PduModeType PduModeRequest)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          retry  = 1u;
    while (retry != 0u)
    {
        Can_ControllerStateType actual_mode = CAN_CS_UNINIT;
        uint8                   driver      = 0u;
        uint8                   valid;
        uint32                  decision = 0u;
        uint32                  lifetime;
        retry = 0u;
        SchM_Enter_CanIf_CANIF_STATE();
        valid             = CanIf_Driver(ControllerId, &driver);
        const uint16 slot = CanIf_Controller(canif_configuration, ControllerId);
        if (slot < CANIF_CONTROLLER_CAPACITY)
        {
            decision = canif_controllers[slot].mode_writes;
        }
        lifetime = canif_generation;
        SchM_Exit_CanIf_CANIF_STATE();
        if ((valid != 0u) && (slot < CANIF_CONTROLLER_CAPACITY))
        {
            if ((Can_GetControllerMode(driver, &actual_mode) == E_OK) && (actual_mode == CAN_CS_STARTED) &&
                ((PduModeRequest == CANIF_OFFLINE) || (PduModeRequest == CANIF_TX_OFFLINE) ||
                 ((CANIF_TX_OFFLINE_ACTIVE_SUPPORT == STD_ON) && (PduModeRequest == CANIF_TX_OFFLINE_ACTIVE)) ||
                 (PduModeRequest == CANIF_ONLINE)))
            {
                SchM_Enter_CanIf_CANIF_STATE();
                if (lifetime != canif_generation)
                {
                    /* Reinitialized meanwhile: the request belonged to the old lifetime. */
                }
                else if (decision != canif_controllers[slot].mode_writes)
                {
                    /* A mode change interleaved: decide again against the actual controller. */
                    retry = 1u;
                }
                else
                {
                    canif_controllers[slot].pdu_mode = PduModeRequest;
                    ++canif_controllers[slot].mode_writes;
                    if (PduModeRequest != CANIF_ONLINE)
                    {
                        CanIf_ClearBuffers(ControllerId);
                    }
                    result = E_OK;
                }
                SchM_Exit_CanIf_CANIF_STATE();
            }
        }
    }
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_GetPduMode(uint8 ControllerId, CanIf_PduModeType *PduModePtr)
{
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanIf_CANIF_STATE();
    const uint16 slot = CanIf_Controller(canif_configuration, ControllerId);
    if ((slot < CANIF_CONTROLLER_CAPACITY) && (PduModePtr != NULL_PTR))
    {
        *PduModePtr = canif_controllers[slot].pdu_mode;
        result      = E_OK;
    }
    SchM_Exit_CanIf_CANIF_STATE();
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    Std_ReturnType        result  = E_NOT_OK;
    CanIf_TxAdmissionType request = {
        .pdu   = {.swPduHandle = TxPduId},
        .route = CANIF_TX_CAPACITY,
        .slot  = CANIF_CONTROLLER_CAPACITY};
    const uint8 controller = CanIf_AdmitTx(&request, PduInfoPtr);
    for (uint8 i = 0u; i < 2u; ++i)
    {
        if (request.errors[i] != 0u)
        {
            (void)Det_ReportRuntimeError(CANIF_MODULE_ID, 0u, CANIF_SID_TRANSMIT, request.errors[i]);
        }
    }
    if (request.simulated)
    {
        CanIf_NotifyTx(TxPduId, E_OK);
        result = E_OK;
    }
    else if (request.route < CANIF_TX_CAPACITY)
    {
        uint8 frame[AUTRA_CAN_FD_MAX_LENGTH];
        if (request.frame_length != 0u)
        {
            for (uint8 byte = 0u; byte < request.frame_length; ++byte)
            {
                frame[byte] = 0u;
            }
            for (uint8 byte = 0u; byte < request.pdu.length; ++byte)
            {
                frame[request.frame_offset + byte] = request.pdu.sdu[byte];
            }
            request.pdu.sdu    = frame;
            request.pdu.length = request.frame_length;
        }
        Std_ReturnType written = CAN_BUSY;
        boolean        retry   = FALSE;
        if (!request.deferred)
        {
            written = Can_Write(request.hoh, &request.pdu);
            retry   = CanIf_SettleDirect(&request, written);
        }
        if (written == CAN_BUSY)
        {
            boolean completed = FALSE;
            result            = CanIf_Queue(&request, &completed);
            retry             = retry || ((result == E_OK) && (completed || request.deferred));
        }
        else
        {
            result = written;
        }
        if (retry)
        {
            CanIf_Drain(controller);
        }
        else
        {
            CanIf_DeliverOwed(controller);
        }
    }
    else
    {
        /* Admission failed. No ledger entry or confirmation is owed. */
    }
    return result;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    boolean deliver = FALSE;
    SchM_Enter_CanIf_CANIF_STATE();
    if ((canif_configuration != NULL_PTR) && (PduInfoPtr != NULL_PTR) && (PduInfoPtr->SduDataPtr != NULL_PTR))
    {
        for (uint16 i = 0u; i < canif_configuration->transmit_count; ++i)
        {
            const CanIf_TxPduConfigType *route = &canif_configuration->transmit[i];
            if (route->pdu == TxPduId)
            {
                const uint16 slot = CanIf_Controller(canif_configuration, route->controller);
                deliver = (slot < CANIF_CONTROLLER_CAPACITY) && (canif_controllers[slot].pdu_mode == CANIF_ONLINE);
                break;
            }
        }
    }
    SchM_Exit_CanIf_CANIF_STATE();
    return deliver ? LSduR_CanIfTriggerTransmit(TxPduId, PduInfoPtr) : E_NOT_OK;
}

CANIF_SEC_CODE void
CanIf_TxConfirmation(PduIdType CanTxPduId)
{
    uint8 deliver    = 0u;
    uint8 controller = 0u;
    SchM_Enter_CanIf_CANIF_STATE();
    if (canif_configuration != NULL_PTR)
    {
        uint16 i;
        for (i = 0u; (i < CANIF_TX_CAPACITY) && (i < canif_configuration->transmit_count); ++i)
        {
            const CanIf_TxPduConfigType *route = &canif_configuration->transmit[i];
            if (route->pdu == CanTxPduId)
            {
                const uint16 slot     = CanIf_Controller(canif_configuration, route->controller);
                uint8        answered = 1u;
                if (canif_accepted[i] != 0u)
                {
                    --canif_accepted[i];
                }
                else if (early[i] < writing[i])
                {
                    ++early[i]; /* Confirmed before its Can_Write returned. */
                }
                else
                {
                    answered = 0u; /* Late: its request already has a result. */
                }
                /* The frame left the controller: a disabled Tx path suppresses its
                 * confirmation (SWS_CANIF_00073, 00489), and STOPPED must not later
                 * report it as failed (SWS_CANIF_00739). */
                deliver = ((answered != 0u) && (slot < CANIF_CONTROLLER_CAPACITY) &&
                           (canif_controllers[slot].pdu_mode == CANIF_ONLINE))
                    ? 1u
                    : 0u;
                if (deliver != 0u)
                {
                    canif_controllers[slot].confirmed = TRUE;
                    ++canif_controllers[slot].completions;
                    controller = route->controller;
                }
                break;
            }
        }
    }
    SchM_Exit_CanIf_CANIF_STATE();
    if (deliver != 0u)
    {
        CanIf_Drain(controller);
        CanIf_NotifyTx(CanTxPduId, E_OK);
    }
}

CANIF_SEC_CODE void
CanIf_ControllerModeIndication(uint8 ControllerId, Can_ControllerStateType ControllerMode)
{
    CanIf_ModeNotificationType notify = NULL_PTR;
    SchM_Enter_CanIf_CANIF_STATE();
    const uint16 slot = CanIf_Controller(canif_configuration, ControllerId);
    if ((slot < CANIF_CONTROLLER_CAPACITY) &&
        ((ControllerMode == CAN_CS_STARTED) || (ControllerMode == CAN_CS_STOPPED) || (ControllerMode == CAN_CS_SLEEP)))
    {
        CanIf_ControllerStateType *state = &canif_controllers[slot];
        state->mode                      = ControllerMode;
        if (ControllerMode == CAN_CS_STOPPED)
        {
            state->pdu_mode = CANIF_TX_OFFLINE;
            ++state->mode_writes;
            CanIf_CancelAccepted(ControllerId, state);
        }
        else if (ControllerMode == CAN_CS_SLEEP)
        {
            state->pdu_mode = CANIF_OFFLINE;
            ++state->mode_writes;
            CanIf_ClearBuffers(ControllerId);
        }
        else
        {
            state->confirmed = FALSE;
            /* STARTED keeps the PDU mode until the upper layer sets it. */
        }
        notify = canif_configuration->controller_mode;
    }
    SchM_Exit_CanIf_CANIF_STATE();
    CanIf_DeliverOwed(ControllerId);
    if (notify != NULL_PTR)
    {
        notify(ControllerId, ControllerMode);
    }
}

CANIF_SEC_CODE void
CanIf_ControllerBusOff(uint8 ControllerId)
{
    CanIf_BusOffNotificationType notify      = NULL_PTR;
    Can_ControllerStateType      actual_mode = CAN_CS_UNINIT;
    uint8                        driver      = 0u;
    uint8                        valid;
    uint32                       lifetime;
    SchM_Enter_CanIf_CANIF_STATE();
    valid             = CanIf_Driver(ControllerId, &driver);
    const uint16 slot = CanIf_Controller(canif_configuration, ControllerId);
    lifetime          = canif_generation;
    SchM_Exit_CanIf_CANIF_STATE();
    if ((valid != 0u) && (slot < CANIF_CONTROLLER_CAPACITY))
    {
        /* The host driver enters STOPPED on bus-off without a separate mode
         * indication. Converge only from its actual reported transition.
         */
        const uint8 stopped =
            ((Can_GetControllerMode(driver, &actual_mode) == E_OK) && (actual_mode == CAN_CS_STOPPED)) ? 1u : 0u;
        SchM_Enter_CanIf_CANIF_STATE();
        if (lifetime == canif_generation)
        {
            CanIf_ControllerStateType *state = &canif_controllers[slot];
            state->pdu_mode                  = CANIF_TX_OFFLINE;
            ++state->mode_writes;
            CanIf_ClearBuffers(ControllerId);
            if ((stopped != 0u) && (state->mode != CAN_CS_STOPPED))
            {
                state->mode = CAN_CS_STOPPED;
                CanIf_CancelAccepted(ControllerId, state);
            }
            notify = canif_configuration->bus_off;
        }
        SchM_Exit_CanIf_CANIF_STATE();
    }
    CanIf_DeliverOwed(ControllerId);
    if (notify != NULL_PTR)
    {
        notify(ControllerId);
    }
}

CANIF_SEC_CODE void
CanIf_RxIndication(const Can_HwType *Mailbox, const PduInfoType *PduInfoPtr)
{
    CanIf_RxPduConfigType selected = {0};
    boolean               matched  = FALSE;
    boolean               metadata = FALSE;
    SchM_Enter_CanIf_CANIF_STATE();
    const uint16 slot = (Mailbox == NULL_PTR) ? CANIF_CONTROLLER_CAPACITY
                                              : CanIf_Controller(canif_configuration, Mailbox->ControllerId);
    if ((slot < CANIF_CONTROLLER_CAPACITY) && (PduInfoPtr != NULL_PTR) && (PduInfoPtr->SduDataPtr != NULL_PTR) &&
        (canif_controllers[slot].mode == CAN_CS_STARTED) &&
        ((canif_controllers[slot].pdu_mode == CANIF_ONLINE) ||
         (canif_controllers[slot].pdu_mode == CANIF_TX_OFFLINE_ACTIVE) ||
         (canif_controllers[slot].pdu_mode == CANIF_TX_OFFLINE)))
    {
        for (uint16 i = 0u; i < canif_configuration->receive_count; ++i)
        {
            const CanIf_RxPduConfigType *candidate = &canif_configuration->receive[i];
            const CanIf_RxFilterType    *filter    = CanIf_Filter(canif_configuration, candidate->pdu);
            if ((candidate->controller == Mailbox->ControllerId) && (candidate->hoh == Mailbox->Hoh) &&
                CanIf_FilterMatches(candidate, filter, Mailbox->CanId))
            {
                selected = *candidate;
                matched  = TRUE;
                metadata = (filter != NULL_PTR);
                if (CanIf_Exact(filter))
                {
                    break;
                }
            }
        }
    }
    SchM_Exit_CanIf_CANIF_STATE();
    if (matched)
    {
        CanIf_DeliverRx(&selected, metadata, Mailbox, PduInfoPtr);
    }
}
#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"

#if (CANIF_TRCV_COUNT > 0u)
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"

CANIF_SEC_CODE Std_ReturnType
CanIf_SetTrcvMode(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode)
{
    CanIf_TransceiverType binding;
    Std_ReturnType        status = E_NOT_OK;
    if (CanIf_Prv_CheckTrcv(TransceiverId, CANIF_SID_SET_TRCV_MODE, CanIf_Prv_ModeError(TransceiverMode), &binding))
    {
        status = binding.set_mode(binding.channel, TransceiverMode);
    }
    return status;
}

CANIF_SEC_CODE Std_ReturnType
CanIf_GetTrcvMode(uint8 TransceiverId, CanTrcv_TrcvModeType *TransceiverModePtr)
{
    CanIf_TransceiverType binding;
    const uint8           error  = (TransceiverModePtr == NULL_PTR) ? CANIF_E_PARAM_POINTER : 0u;
    Std_ReturnType        status = E_NOT_OK;
    if (CanIf_Prv_CheckTrcv(TransceiverId, CANIF_SID_GET_TRCV_MODE, error, &binding))
    {
        CanTrcv_TrcvModeType mode = CANTRCV_TRCVMODE_STANDBY;
        status                    = binding.get_mode(binding.channel, &mode);
        if (status == E_OK)
        {
            *TransceiverModePtr = mode;
        }
    }
    return status;
}

CANIF_SEC_CODE void
CanIf_TrcvModeIndication(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode)
{
    CanIf_TransceiverType binding;
    if (CanIf_Prv_CheckTrcv(TransceiverId, CANIF_SID_TRCV_INDICATION, CanIf_Prv_ModeError(TransceiverMode), &binding))
    {
        if (binding.indicate != NULL_PTR)
        {
            binding.indicate(TransceiverId, TransceiverMode);
        }
    }
}

#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#endif
