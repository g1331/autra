/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      PduR.c
 *  @module    PduR  (BSW / Communication)
 *  @brief     Standard PduR with immutable one-to-one local and direct IF
 *             gateway routes.
 *  @details   PDUR_STATE protects one-time configuration publication and
 *             pointer reads.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_Xcp.h"
#include "PduR_Dcm.h"
#include "PduR_CanIf.h"
#include "PduR_CanNm.h"
#include "PduR_CanTp.h"
#include "SchM_PduR.h"
#include "Det.h"
#include "Ecu_ProfileConfig.h"
#if defined(ECU_LINIF_ENABLED) && (ECU_LINIF_ENABLED == STD_ON)
#include "PduR_LinIf.h"
#endif
#if (ECU_CDD_TX_ENABLED == STD_ON)
#include "PduR_Cfg.h"
#endif

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "PduR.c -> SchM_PduR.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "PduR.c -> SchM_PduR.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "PduR.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "PduR.c -> Det.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#if !(ECU_CDD_TX_ENABLED == STD_ON)
/** Standalone configurations retain the interface-only CDD contract. */
#define PDUR_CDD_LOWER_MODULE PDUR_LO_LSDUR
#endif

/* ============================================================================
 *  [04] PRIVATE DATA
 * ============================================================================ */

#define PDUR_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "PduR_MemMap.h"
/* PDUR_STATE protects pointer publication and reads. The accepted objects are immutable. Init
 * publishes only while NULL and never resets the published pointer. */
static const PduR_PBConfigType *pdur_configuration
    PDUR_VAR_CLEARED; /**< First accepted route set; Init never replaces it. */
#define PDUR_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "PduR_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "PduR.c -> PduR_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "PduR.c -> PduR_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [05] PRIVATE FUNCTIONS
 * ============================================================================ */

#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
static PDUR_CODE boolean PduR_ValidTransport(const PduR_PBConfigType *config)
{
    boolean valid = TRUE;
    for (uint16 i = 0u; i < config->transport_count; ++i)
    {
        uint16                  j;
        const PduR_TpRouteType *route    = &config->transport[i];
        const boolean           valid_tx = route->receive_only
            ? ((route->copy_tx == NULL_PTR) && (route->confirmation == NULL_PTR))
            : ((route->copy_tx != NULL_PTR) && (route->confirmation != NULL_PTR));
        if ((route->start == NULL_PTR) || (route->copy_rx == NULL_PTR) ||
            (route->receive == NULL_PTR) || (!valid_tx))
        {
            valid = FALSE;
        }
        for (j = 0u; j < i; ++j)
        {
            const PduR_TpRouteType *prior = &config->transport[j];
            if ((route->lower_rx == prior->lower_rx) ||
                ((route->start == prior->start) && (route->upper_rx == prior->upper_rx)) ||
                ((route->copy_tx != NULL_PTR) && (prior->copy_tx != NULL_PTR) &&
                 ((route->lower_tx == prior->lower_tx) ||
                  ((route->copy_tx == prior->copy_tx) && (route->upper_tx == prior->upper_tx)))))
            {
                valid = FALSE;
            }
        }
    }
    return valid;
}

static PDUR_CODE boolean PduR_Valid(const PduR_PBConfigType *config)
{
    boolean valid = FALSE;
    if ((config != NULL_PTR) && ((config->receive_count == 0u) || (config->receive != NULL_PTR)) &&
        ((config->transmit_count == 0u) || (config->transmit != NULL_PTR)) &&
        ((config->transport_count == 0u) || (config->transport != NULL_PTR)))
    {
        uint16 i;
        valid = TRUE;
        for (i = 0u; i < config->receive_count; ++i)
        {
            uint16                  j;
            const PduR_RxRouteType *route = &config->receive[i];
            if (((route->indication == NULL_PTR) == (route->forward == NULL_PTR)) ||
                ((route->forward != NULL_PTR) && (route->maximum == 0u)))
            {
                valid = FALSE;
            }
            for (j = 0u; j < i; ++j)
            {
                if (config->receive[i].lower == config->receive[j].lower)
                {
                    valid = FALSE;
                }
            }
        }
        for (i = 0u; i < config->transmit_count; ++i)
        {
            uint16                  j;
            const PduR_TxRouteType *route = &config->transmit[i];
            /* CanTp confirms through the transport routes; IF routes confirm here. */
            if (((route->module != PDUR_UP_COM) && (route->module != PDUR_UP_DCM) &&
                 (route->module != PDUR_UP_CDD) && (route->module != PDUR_UP_XCP)) ||
                ((route->module == PDUR_UP_XCP) && (route->lower_module != PDUR_LO_LSDUR)) ||
                ((route->lower_module != PDUR_LO_LSDUR) && (route->lower_module != PDUR_LO_CANTP) &&
                 (route->lower_module != PDUR_LO_LINIF) &&
                 (route->lower_module != PDUR_LO_CANNM)) ||
                ((route->lower_module == PDUR_LO_CANNM) &&
                 ((route->module != PDUR_UP_COM) || (route->confirmation == NULL_PTR) ||
                  (route->trigger == NULL_PTR))) ||
                ((route->module == PDUR_UP_CDD) &&
                 (route->lower_module != PDUR_CDD_LOWER_MODULE)) ||
                (((route->lower_module == PDUR_LO_LSDUR) ||
                  (route->lower_module == PDUR_LO_LINIF)) &&
                 (route->confirmation == NULL_PTR)) ||
                (route->transmit == NULL_PTR))
            {
                valid = FALSE;
            }
            for (j = 0u; j < i; ++j)
            {
                if (((route->lower_module == config->transmit[j].lower_module) &&
                     (route->lower == config->transmit[j].lower)) ||
                    ((route->module == config->transmit[j].module) &&
                     (route->upper == config->transmit[j].upper)))
                {
                    valid = FALSE;
                }
            }
        }
        valid = PduR_ValidTransport(config) && valid;
    }
    return valid;
}

/* The area guards only the published pointer. The configuration it points to is
 * immutable and stays published, so routing reads it and calls other modules outside. */
static PDUR_CODE const PduR_PBConfigType *PduR_Configuration(void)
{
    const PduR_PBConfigType *config;
    SchM_Enter_PduR_PDUR_STATE();
    config = pdur_configuration;
    SchM_Exit_PduR_PDUR_STATE();
    return config;
}

static PDUR_CODE const PduR_TpRouteType *PduR_Transport(PduIdType id, boolean receive)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    const PduR_TpRouteType  *result = NULL_PTR;
    if (config != NULL_PTR)
    {
        uint16 i;
        for (i = 0u; i < config->transport_count; ++i)
        {
            const PduR_TpRouteType *route = &config->transport[i];
            if (((receive == TRUE) && (route->lower_rx == id)) ||
                ((receive == FALSE) && (route->copy_tx != NULL_PTR) && (route->lower_tx == id)))
            {
                result = route;
                break;
            }
        }
    }
    return result;
}

static PDUR_CODE Std_ReturnType
PduR_Transmit(PduR_UpperType module, PduIdType id, const PduInfoType *info)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    Std_ReturnType           result = E_NOT_OK;
    if ((config != NULL_PTR) && (info != NULL_PTR))
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->module == module) && (route->upper == id))
            {
                result = route->transmit(route->lower, info);
                break;
            }
        }
    }
    return result;
}

static PDUR_CODE void PduR_Forward(const PduR_RxRouteType *route, const PduInfoType *info)
{
    PduInfoType outgoing = *info;
    /* SWS_PduR_00783: only the descriptor is shortened. */
    if (outgoing.SduLength > route->maximum)
    {
        outgoing.SduLength = route->maximum;
    }
    /* SWS_PduR_00256: direct IF gateway requests are never retried. */
    (void)route->forward(route->destination, &outgoing);
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"

#if (ECU_CDD_TX_ENABLED == STD_ON)
#if (PDUR_CDD_CANCEL_RX_ENABLED == STD_ON) || (PDUR_CDD_CANCEL_TX_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
static PDUR_CODE Std_ReturnType
PduR_Cancel(const PduR_CancelRouteType *routes, uint16 count, PduIdType id)
{
    Std_ReturnType result = E_NOT_OK;
    if (PduR_Configuration() == &PduR_Config)
    {
        for (uint16 i = 0u; i < count; ++i)
        {
            if (routes[i].upper == id)
            {
                result = routes[i].cancel(routes[i].lower);
                break;
            }
        }
    }
    return result;
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"

#if defined(ECU_LINIF_ENABLED) && (ECU_LINIF_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE void PduR_LinIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    PduR_CanIfRxIndication(RxPduId, PduInfoPtr);
}

PDUR_CODE void PduR_LinIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    if (config != NULL_PTR)
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == PDUR_LO_LINIF) && (route->lower == TxPduId))
            {
                route->confirmation(route->upper, result);
                break;
            }
        }
    }
}

PDUR_CODE Std_ReturnType PduR_LinIfTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    Std_ReturnType           result = E_NOT_OK;
    if ((config != NULL_PTR) && (PduInfoPtr != NULL_PTR))
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == PDUR_LO_LINIF) && (route->lower == TxPduId) &&
                (route->trigger != NULL_PTR))
            {
                result = route->trigger(route->upper, PduInfoPtr);
                break;
            }
        }
    }
    return result;
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#endif
#endif
#endif

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE BufReq_ReturnType PduR_CanTpStartOfReception(
    PduIdType          id,
    const PduInfoType *info,
    PduLengthType      length,
    PduLengthType     *available)
{
    const PduR_TpRouteType *route = PduR_Transport(id, TRUE);
    return (route == NULL_PTR) ? BUFREQ_E_NOT_OK
                               : route->start(route->upper_rx, info, length, available);
}

PDUR_CODE BufReq_ReturnType
PduR_CanTpCopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *available)
{
    const PduR_TpRouteType *route = PduR_Transport(id, TRUE);
    return (route == NULL_PTR) ? BUFREQ_E_NOT_OK : route->copy_rx(route->upper_rx, info, available);
}

PDUR_CODE void PduR_CanTpRxIndication(PduIdType id, Std_ReturnType result)
{
    const PduR_TpRouteType *route = PduR_Transport(id, TRUE);
    if (route != NULL_PTR)
    {
        route->receive(route->upper_rx, result);
    }
}

PDUR_CODE BufReq_ReturnType PduR_CanTpCopyTxData(
    PduIdType            id,
    const PduInfoType   *info,
    const RetryInfoType *retry,
    PduLengthType       *available)
{
    const PduR_TpRouteType *route = PduR_Transport(id, FALSE);
    return (route == NULL_PTR) ? BUFREQ_E_NOT_OK
                               : route->copy_tx(route->upper_tx, info, retry, available);
}

PDUR_CODE void PduR_CanTpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    const PduR_TpRouteType *route = PduR_Transport(id, FALSE);
    if (route != NULL_PTR)
    {
        route->confirmation(route->upper_tx, result);
    }
}

/* Only PDUR_UNINIT accepts a configuration: there is no PDUR_ONLINE -> PDUR_ONLINE
 * transition (SWS_PduR_00100), so routes in flight never see another configuration. */
PDUR_CODE void PduR_Init(const PduR_PBConfigType *ConfigPtr)
{
    if (PduR_Valid(ConfigPtr) == TRUE)
    {
        SchM_Enter_PduR_PDUR_STATE();
        if (pdur_configuration == NULL_PTR)
        {
            pdur_configuration = ConfigPtr;
        }
        SchM_Exit_PduR_PDUR_STATE();
    }
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
PDUR_CODE PduR_PBConfigIdType PduR_GetConfigurationId(void)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    return (config == NULL_PTR) ? 0u : config->id;
}

/* The selected configuration has no PduRRoutingPathGroup: every id is unknown and the
 * call returns with no action (SWS_PduR_00647). */
/* MR12 RULE 8.7 VIOLATION: standard API with external linkage (SWS_PduR_00615) that no
 * module of the selected program calls; see the PduR deviation record. */
PDUR_CODE void PduR_EnableRouting(PduR_RoutingPathGroupIdType id)
{
    (void)id;
}

/* MR12 RULE 8.7 VIOLATION: standard API with external linkage (SWS_PduR_00617) that no
 * module of the selected program calls; see the PduR deviation record. */
PDUR_CODE void PduR_DisableRouting(PduR_RoutingPathGroupIdType id, boolean initialize)
{
    (void)id;
    (void)initialize;
}

PDUR_CODE Std_ReturnType PduR_XcpTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    return PduR_Transmit(PDUR_UP_XCP, TxPduId, PduInfoPtr);
}

PDUR_CODE Std_ReturnType PduR_ComTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    return PduR_Transmit(PDUR_UP_COM, TxPduId, PduInfoPtr);
}

PDUR_CODE Std_ReturnType PduR_DcmTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    return PduR_Transmit(PDUR_UP_DCM, TxPduId, PduInfoPtr);
}

#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#if (ECU_CDD_TX_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE Std_ReturnType PDUR_CDD_TRANSMIT(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    return PduR_Transmit(PDUR_UP_CDD, TxPduId, PduInfoPtr);
}

#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#if (PDUR_CDD_CANCEL_RX_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE Std_ReturnType PDUR_CDD_CANCEL_RECEIVE(PduIdType RxPduId)
{
    return PduR_Cancel(PduR_CancelRxRoutes, PDUR_CDD_CHANNEL_COUNT, RxPduId);
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#endif

#if (PDUR_CDD_CANCEL_TX_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE Std_ReturnType PDUR_CDD_CANCEL_TRANSMIT(PduIdType TxPduId)
{
    return PduR_Cancel(PduR_CancelTxRoutes, PDUR_CDD_CHANNEL_COUNT, TxPduId);
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#endif
#endif
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE void PduR_CanIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    if ((config != NULL_PTR) && (PduInfoPtr != NULL_PTR))
    {
        uint16 i;
        for (i = 0u; i < config->receive_count; ++i)
        {
            const PduR_RxRouteType *route = &config->receive[i];
            if (route->lower == RxPduId)
            {
                if (route->forward != NULL_PTR)
                {
                    PduR_Forward(route, PduInfoPtr);
                }
                else
                {
                    route->indication(route->destination, PduInfoPtr);
                }
                break;
            }
        }
    }
}

static PDUR_CODE void PduR_Result(PduR_LowerType module, PduIdType TxPduId, Std_ReturnType result)
{
    /* The direct gateway has no upper completion callback (SWS_PduR_00640). */
    const PduR_PBConfigType *config = PduR_Configuration();
    if (config != NULL_PTR)
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == module) && (route->lower == TxPduId))
            {
                route->confirmation(route->upper, result);
                break;
            }
        }
    }
}

static PDUR_CODE Std_ReturnType
PduR_Fill(PduR_LowerType module, PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    Std_ReturnType           result = E_NOT_OK;
    if ((config != NULL_PTR) && (PduInfoPtr != NULL_PTR))
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == module) && (route->lower == TxPduId) &&
                (route->trigger != NULL_PTR))
            {
                result = route->trigger(route->upper, PduInfoPtr);
                break;
            }
        }
    }
    return result;
}

PDUR_CODE void PduR_CanIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    PduR_Result(PDUR_LO_LSDUR, TxPduId, result);
}

PDUR_CODE Std_ReturnType PduR_CanIfTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    return PduR_Fill(PDUR_LO_LSDUR, TxPduId, PduInfoPtr);
}

PDUR_CODE void PduR_CanNmTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    PduR_Result(PDUR_LO_CANNM, TxPduId, result);
}

PDUR_CODE Std_ReturnType PduR_CanNmTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    return PduR_Fill(PDUR_LO_CANNM, TxPduId, PduInfoPtr);
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"

#if defined(ECU_LINIF_ENABLED) && (ECU_LINIF_ENABLED == STD_ON)
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"
PDUR_CODE void PduR_LinIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    PduR_CanIfRxIndication(RxPduId, PduInfoPtr);
}

PDUR_CODE void PduR_LinIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    if (config != NULL_PTR)
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == PDUR_LO_LINIF) && (route->lower == TxPduId))
            {
                route->confirmation(route->upper, result);
                break;
            }
        }
    }
}

PDUR_CODE Std_ReturnType PduR_LinIfTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    const PduR_PBConfigType *config = PduR_Configuration();
    Std_ReturnType           result = E_NOT_OK;
    if ((config != NULL_PTR) && (PduInfoPtr != NULL_PTR))
    {
        uint16 i;
        for (i = 0u; i < config->transmit_count; ++i)
        {
            const PduR_TxRouteType *route = &config->transmit[i];
            if ((route->lower_module == PDUR_LO_LINIF) && (route->lower == TxPduId) &&
                (route->trigger != NULL_PTR))
            {
                result = route->trigger(route->upper, PduInfoPtr);
                break;
            }
        }
    }
    return result;
}
#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"
#endif
