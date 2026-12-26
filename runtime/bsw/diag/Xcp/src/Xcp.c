/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Xcp.c
 *  @module    Xcp  (BSW / Diagnostic)
 *  @brief     Single-channel XCP slave.
 *  @details   XCP_STATE protects the session and bound RAM accesses.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Xcp.h"
#include "Xcp_CanIf.h"
#include "PduR_Xcp.h"
#include "Det.h"
#include "SchM_Xcp.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(XCP_AR_RELEASE_MAJOR_VERSION) || !defined(XCP_AR_RELEASE_MINOR_VERSION)
#error "Xcp.c -> Xcp.h: missing AUTOSAR release"
#elif (XCP_AR_RELEASE_MAJOR_VERSION != 4U) || (XCP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> Xcp.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(XCP_AR_RELEASE_MAJOR_VERSION) || !defined(XCP_AR_RELEASE_MINOR_VERSION)
#error "Xcp.c -> Xcp_CanIf.h: missing AUTOSAR release"
#elif (XCP_AR_RELEASE_MAJOR_VERSION != 4U) || (XCP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> Xcp_CanIf.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PDUR_AR_RELEASE_MAJOR_VERSION) || !defined(PDUR_AR_RELEASE_MINOR_VERSION)
#error "Xcp.c -> PduR_Xcp.h: missing AUTOSAR release"
#elif (PDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (PDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> PduR_Xcp.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Xcp.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Xcp.c -> SchM_Xcp.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> SchM_Xcp.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define XCP_ERR_RANGE   0x22u
#define XCP_ERR_ACCESS  0x24u
#define XCP_ERR_UNKNOWN 0x20u
#define XCP_MAX_CTO     12u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    const Xcp_ConfigType *config;                /**< NULL until successful initialization. */
    boolean               connected;             /**< Only CONNECT accepted until true. */
    boolean               pending;               /**< One outstanding PduR request until confirmation. */
    boolean               valid;                 /**< MTA established by SET_MTA, short command or GET_ID. */
    boolean               identification;        /**< MTA indexes the read-only identifier instead of RAM. */
    uint32                mta;                   /**< Next logical byte, never a machine address. */
    uint8                 response[XCP_MAX_CTO]; /**< Stable until the lower layer completes. */
} Xcp_SessionType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define XCP_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"
static XCP_SEC_VAR_CLEARED Xcp_SessionType xcp_session; /**< One outstanding CTO at most. */
#define XCP_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Xcp_MemMap.h"

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"
static XCP_SEC_CODE void
Xcp_Report(uint8 api, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(XCP_MODULE_ID, 0u, api, error);
    }
}

static XCP_SEC_CODE uint32
Xcp_Address(const uint8 *cmd)
{
    return (uint32)cmd[4] | ((uint32)cmd[5] << 8u) | ((uint32)cmd[6] << 16u) | ((uint32)cmd[7] << 24u);
}

static XCP_SEC_CODE const Xcp_MemoryRegionType *
Xcp_Find(uint32 address, uint8 length)
{
    const Xcp_ConfigType       *cfg   = xcp_session.config;
    const Xcp_MemoryRegionType *match = NULL_PTR;
    for (uint16 i = 0u; (i < cfg->count) && (match == NULL_PTR); ++i)
    {
        const Xcp_MemoryRegionType *region = &cfg->regions[i];
        if (address >= region->address)
        {
            const uint32 offset = address - region->address;
            if ((offset <= region->size) && (length <= (region->size - offset)))
            {
                match = region;
            }
        }
    }
    return match;
}

static XCP_SEC_CODE uint8
Xcp_Transfer(const uint8 *cmd, boolean write, boolean direct)
{
    const uint8  length   = cmd[1];
    const uint8  start    = direct ? 8u : 2u;
    const uint32 address  = direct ? Xcp_Address(cmd) : xcp_session.mta;
    const uint8  overhead = write ? start : 1u;
    uint8        error    = 0u;
    if ((length == 0u) || (((uint32)length + overhead) > xcp_session.config->cto) || (direct && (cmd[3] != 0u)) ||
        ((!direct) && (!xcp_session.valid)))
    {
        error = XCP_ERR_RANGE;
    }
    else if ((!direct) && xcp_session.identification)
    {
        const uint8 id[5] = {0x41u, 0x75u, 0x74u, 0x72u, 0x61u};
        if (write)
        {
            error = XCP_ERR_ACCESS;
        }
        else if ((address > 5u) || (length > (5u - address)))
        {
            error = XCP_ERR_RANGE;
        }
        else
        {
            for (uint8 i = 0u; i < length; ++i)
            {
                xcp_session.response[1u + i] = id[address + i];
            }
        }
    }
    else
    {
        const Xcp_MemoryRegionType *region = Xcp_Find(address, length);
        if (region == NULL_PTR)
        {
            error = XCP_ERR_RANGE;
        }
        else if (write && (region->write == NULL_PTR))
        {
            error = XCP_ERR_ACCESS;
        }
        else
        {
            const uint32 offset = address - region->address;
            for (uint8 i = 0u; i < length; ++i)
            {
                if (write)
                {
                    region->write[offset + i] = cmd[start + i];
                }
                else
                {
                    xcp_session.response[1u + i] = region->read[offset + i];
                }
            }
            xcp_session.identification = FALSE;
        }
    }
    if (error == 0u)
    {
        xcp_session.valid = length <= (0xFFFFFFFFu - address);
        if (xcp_session.valid)
        {
            xcp_session.mta = address + length;
        }
    }
    return error;
}

static XCP_SEC_CODE uint8
Xcp_MemoryCommand(const uint8 *cmd)
{
    uint8 error = 0u;
    switch (cmd[0])
    {
        case 0xFAu: /* GET_ID, transfer via UPLOAD */
            if (cmd[1] != 0u)
            {
                error = XCP_ERR_RANGE;
            }
            else
            {
                xcp_session.mta            = 0u;
                xcp_session.identification = TRUE;
                xcp_session.valid          = TRUE;
                xcp_session.response[4]    = 5u;
            }
            break;
        case 0xF6u: /* SET_MTA */
            xcp_session.valid = FALSE;
            if ((cmd[3] != 0u) || (Xcp_Find(Xcp_Address(cmd), 1u) == NULL_PTR))
            {
                error = XCP_ERR_RANGE;
            }
            else
            {
                xcp_session.identification = FALSE;
                xcp_session.valid          = TRUE;
                xcp_session.mta            = Xcp_Address(cmd);
            }
            break;
        case 0xF5u: /* UPLOAD */
        case 0xF4u: /* SHORT_UPLOAD */
            error = Xcp_Transfer(cmd, FALSE, cmd[0] == 0xF4u);
            break;
        case 0xF0u: /* DOWNLOAD */
        case 0xEDu: /* SHORT_DOWNLOAD */
            error = Xcp_Transfer(cmd, TRUE, cmd[0] == 0xEDu);
            break;
        default: /* Including DAQ, STIM and every PROGRAM command. */
            error = XCP_ERR_UNKNOWN;
            break;
    }
    return error;
}

static XCP_SEC_CODE void
Xcp_Command(const uint8 *cmd)
{
    uint8  error    = 0u;
    uint8 *response = xcp_session.response;
    for (uint8 i = 0u; i < XCP_MAX_CTO; ++i)
    {
        response[i] = 0u;
    }
    response[0] = 0xFFu;
    switch (cmd[0])
    {
        case 0xFFu: /* CONNECT, byte addressing, Intel, CAL/PAG only */
            if (cmd[1] == 0u)
            {
                xcp_session.connected = TRUE;
                xcp_session.valid     = FALSE;
                response[1]           = 1u;
                response[2]           = 0x80u;
                response[3]           = xcp_session.config->cto;
                response[4]           = xcp_session.config->cto;
                response[6]           = 1u;
                response[7]           = 1u;
            }
            else
            {
                error = XCP_ERR_RANGE;
            }
            break;
        case 0xFEu: /* DISCONNECT */
            xcp_session.connected = FALSE;
            xcp_session.valid     = FALSE;
            break;
        case 0xFDu: /* GET_STATUS: no protection, pending events or DAQ. */
            break;
        case 0xFCu: /* SYNCH always returns ERR_CMD_SYNCH. */
            response[0] = 0xFEu;
            break;
        case 0xFBu: /* GET_COMM_MODE_INFO: no optional transfers. */
            response[7] = 0x10u;
            break;
        default:
            error = Xcp_MemoryCommand(cmd);
            break;
    }
    if (error != 0u)
    {
        response[0] = 0xFEu;
        response[1] = error;
    }
}
#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"
XCP_SEC_CODE void
Xcp_Init(const Xcp_ConfigType *ConfigPtr)
{
    if ((ConfigPtr == NULL_PTR) || (ConfigPtr->regions == NULL_PTR) || (ConfigPtr->count == 0u) ||
        ((ConfigPtr->cto != 8u) && (ConfigPtr->cto != XCP_MAX_CTO)))
    {
        Xcp_Report(0u, 0x04u);
    }
    else
    {
        SchM_Enter_Xcp_XCP_STATE();
        xcp_session = (Xcp_SessionType){.config = ConfigPtr};
        SchM_Exit_Xcp_XCP_STATE();
    }
}

XCP_SEC_CODE void
Xcp_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    uint8 error = 0u;
    SchM_Enter_Xcp_XCP_STATE();
    if (xcp_session.config == NULL_PTR)
    {
        error = 0x02u;
    }
    else if (TxPduId != xcp_session.config->tx)
    {
        error = 0x03u;
    }
    else if (xcp_session.pending)
    {
        xcp_session.pending = FALSE;
        if (result != E_OK)
        {
            xcp_session.connected = FALSE;
            xcp_session.valid     = FALSE;
        }
    }
    else
    {
        /* No transfer to release. */
    }
    SchM_Exit_Xcp_XCP_STATE();
    Xcp_Report(0x40u, error);
}

XCP_SEC_CODE void
Xcp_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    uint8                 error = 0u;
    const Xcp_ConfigType *cfg;
    boolean               send = FALSE;
    SchM_Enter_Xcp_XCP_STATE();
    cfg = xcp_session.config;
    if (cfg == NULL_PTR)
    {
        error = 0x02u;
    }
    else if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
    {
        error = 0x12u;
    }
    else if (RxPduId != cfg->rx)
    {
        error = 0x03u;
    }
    else if (
        (!xcp_session.pending) && (PduInfoPtr->SduLength == cfg->cto) &&
        (xcp_session.connected || (PduInfoPtr->SduDataPtr[0] == 0xFFu)))
    {
        Xcp_Command(PduInfoPtr->SduDataPtr);
        xcp_session.pending = TRUE;
        send                = TRUE;
    }
    else
    {
        /* Ignore unconnected, busy and non-fixed-DLC packets. */
    }
    SchM_Exit_Xcp_XCP_STATE();
    Xcp_Report(0x42u, error);
    if (send)
    {
        const PduInfoType    response = {xcp_session.response, NULL_PTR, cfg->cto};
        const Std_ReturnType result   = PduR_XcpTransmit(cfg->tx, &response);
        if (result != E_OK)
        {
            Xcp_TxConfirmation(cfg->tx, result);
        }
    }
}

XCP_SEC_CODE void
Xcp_CanIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    Xcp_RxIndication(RxPduId, PduInfoPtr);
}

XCP_SEC_CODE void
Xcp_CanIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    Xcp_TxConfirmation(TxPduId, result);
}
#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"
