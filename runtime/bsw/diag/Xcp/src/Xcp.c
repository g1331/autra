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
#include "Xcp_Cfg.h"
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
#error "Xcp.c -> Xcp_Cfg.h: missing AUTOSAR release"
#elif (XCP_AR_RELEASE_MAJOR_VERSION != 4U) || (XCP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Xcp.c -> Xcp_Cfg.h: incompatible AUTOSAR release"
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

#define XCP_INSTANCE_ID         0u
#define XCP_SID_INIT            0x00u
#define XCP_SID_TX_CONFIRMATION 0x40u
#define XCP_SID_RX_INDICATION   0x42u
#define XCP_E_UNINIT            0x02u
#define XCP_E_INVALID_PDUID     0x03u
#define XCP_E_INIT_FAILED       0x04u
#define XCP_E_PARAM_POINTER     0x12u

#define XCP_CMD_CONNECT            0xFFu
#define XCP_CMD_DISCONNECT         0xFEu
#define XCP_CMD_GET_STATUS         0xFDu
#define XCP_CMD_SYNCH              0xFCu
#define XCP_CMD_GET_COMM_MODE_INFO 0xFBu
#define XCP_CMD_GET_ID             0xFAu
#define XCP_CMD_SET_MTA            0xF6u
#define XCP_CMD_UPLOAD             0xF5u
#define XCP_CMD_SHORT_UPLOAD       0xF4u
#define XCP_CMD_DOWNLOAD           0xF0u
#define XCP_CMD_SHORT_DOWNLOAD     0xEDu

#define XCP_PID_RES            0xFFu
#define XCP_PID_ERR            0xFEu
#define XCP_ERR_CMD_SYNCH      0x00u
#define XCP_ERR_RANGE          0x22u
#define XCP_ERR_ACCESS         0x24u
#define XCP_ERR_UNKNOWN        0x20u
#define XCP_MIN_CTO            8u
#define XCP_MAX_CTO            12u
#define XCP_ID_LENGTH          5u
#define XCP_RESOURCE_CAL_PAG   0x01u
#define XCP_COMM_MODE_OPTIONAL 0x80u
#define XCP_PROTOCOL_MAJOR     1u
#define XCP_TRANSPORT_MAJOR    1u
#define XCP_DRIVER_VERSION     0x10u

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

#if (XCP_DEV_ERROR_DETECT == STD_ON)
#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"
static XCP_SEC_CODE void
Xcp_Prv_Report(uint8 api, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(XCP_MODULE_ID, XCP_INSTANCE_ID, api, error);
    }
}
#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"
#else
#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"
static XCP_SEC_CODE void
Xcp_Prv_Report(uint8 api, uint8 error)
{
    (void)api;
    (void)error;
}
#define XCP_STOP_SEC_CODE
#include "Xcp_MemMap.h"
#endif

#define XCP_START_SEC_CODE
#include "Xcp_MemMap.h"
static XCP_SEC_CODE uint32
Xcp_Prv_Address(const uint8 *cmd)
{
    return (uint32)cmd[4] | ((uint32)cmd[5] << 8u) | ((uint32)cmd[6] << 16u) | ((uint32)cmd[7] << 24u);
}

static XCP_SEC_CODE const Xcp_MemoryRegionType *
Xcp_Prv_Find(uint32 address, uint8 length)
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
Xcp_Prv_Transfer(const uint8 *cmd, boolean write, boolean direct)
{
    const uint8  length   = cmd[1];
    const uint8  start    = direct ? 8u : 2u;
    const uint32 address  = direct ? Xcp_Prv_Address(cmd) : xcp_session.mta;
    const uint8  overhead = write ? start : 1u;
    uint8        error    = 0u;

    if ((length == 0u) || (((uint32)length + overhead) > xcp_session.config->cto) || (direct && (cmd[3] != 0u)) ||
        ((!direct) && (!xcp_session.valid)))
    {
        error = XCP_ERR_RANGE;
    }
    else if ((!direct) && xcp_session.identification)
    {
        const uint8 id[XCP_ID_LENGTH] = {(uint8)'A', (uint8)'u', (uint8)'t', (uint8)'r', (uint8)'a'};
        if (write)
        {
            error = XCP_ERR_ACCESS;
        }
        else if ((address > XCP_ID_LENGTH) || (length > (XCP_ID_LENGTH - address)))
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
        const Xcp_MemoryRegionType *region = Xcp_Prv_Find(address, length);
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

    /* A transfer ending at the last byte is valid, but the next MTA would wrap. */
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
Xcp_Prv_MemoryCommand(const uint8 *cmd)
{
    uint8 error = 0u;

    switch (cmd[0])
    {
        case XCP_CMD_GET_ID: /* The next UPLOAD reads the identifier. */
            if (cmd[1] != 0u)
            {
                error = XCP_ERR_RANGE;
            }
            else
            {
                xcp_session.mta            = 0u;
                xcp_session.identification = TRUE;
                xcp_session.valid          = TRUE;
                xcp_session.response[4]    = XCP_ID_LENGTH;
            }
            break;
        case XCP_CMD_SET_MTA:
            xcp_session.valid = FALSE;
            if ((cmd[3] != 0u) || (Xcp_Prv_Find(Xcp_Prv_Address(cmd), 1u) == NULL_PTR))
            {
                error = XCP_ERR_RANGE;
            }
            else
            {
                xcp_session.identification = FALSE;
                xcp_session.valid          = TRUE;
                xcp_session.mta            = Xcp_Prv_Address(cmd);
            }
            break;
        case XCP_CMD_UPLOAD:
        case XCP_CMD_SHORT_UPLOAD:
            error = Xcp_Prv_Transfer(cmd, FALSE, cmd[0] == XCP_CMD_SHORT_UPLOAD);
            break;
        case XCP_CMD_DOWNLOAD:
        case XCP_CMD_SHORT_DOWNLOAD:
            error = Xcp_Prv_Transfer(cmd, TRUE, cmd[0] == XCP_CMD_SHORT_DOWNLOAD);
            break;
        default: /* Including DAQ, STIM and every PROGRAM command. */
            error = XCP_ERR_UNKNOWN;
            break;
    }

    return error;
}

static XCP_SEC_CODE void
Xcp_Prv_Command(const uint8 *cmd)
{
    uint8  error    = 0u;
    uint8 *response = xcp_session.response;

    for (uint8 i = 0u; i < XCP_MAX_CTO; ++i)
    {
        response[i] = 0u;
    }
    response[0] = XCP_PID_RES;

    switch (cmd[0])
    {
        case XCP_CMD_CONNECT: /* Byte addressing, little endian, CAL/PAG only. */
            if (cmd[1] == 0u)
            {
                xcp_session.connected = TRUE;
                xcp_session.valid     = FALSE;
                response[1]           = XCP_RESOURCE_CAL_PAG;
                response[2]           = XCP_COMM_MODE_OPTIONAL;
                response[3]           = xcp_session.config->cto;
                response[4]           = xcp_session.config->cto;
                response[6]           = XCP_PROTOCOL_MAJOR;
                response[7]           = XCP_TRANSPORT_MAJOR;
            }
            else
            {
                error = XCP_ERR_RANGE;
            }
            break;
        case XCP_CMD_DISCONNECT:
            xcp_session.connected = FALSE;
            xcp_session.valid     = FALSE;
            break;
        case XCP_CMD_GET_STATUS: /* No protection, pending events or DAQ. */
            break;
        case XCP_CMD_SYNCH: /* The error PID is required even though the error code is zero. */
            response[0] = XCP_PID_ERR;
            response[1] = XCP_ERR_CMD_SYNCH;
            break;
        case XCP_CMD_GET_COMM_MODE_INFO: /* No optional transfers. */
            response[7] = XCP_DRIVER_VERSION;
            break;
        default:
            error = Xcp_Prv_MemoryCommand(cmd);
            break;
    }

    if (error != 0u)
    {
        response[0] = XCP_PID_ERR;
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
        ((ConfigPtr->cto != XCP_MIN_CTO) && (ConfigPtr->cto != XCP_MAX_CTO)))
    {
        Xcp_Prv_Report(XCP_SID_INIT, XCP_E_INIT_FAILED);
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
        error = XCP_E_UNINIT;
    }
    else if (TxPduId != xcp_session.config->tx)
    {
        error = XCP_E_INVALID_PDUID;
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

    Xcp_Prv_Report(XCP_SID_TX_CONFIRMATION, error);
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
        error = XCP_E_UNINIT;
    }
    else if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
    {
        error = XCP_E_PARAM_POINTER;
    }
    else if (RxPduId != cfg->rx)
    {
        error = XCP_E_INVALID_PDUID;
    }
    else if (
        (!xcp_session.pending) && (PduInfoPtr->SduLength == cfg->cto) &&
        (xcp_session.connected || (PduInfoPtr->SduDataPtr[0] == XCP_CMD_CONNECT)))
    {
        Xcp_Prv_Command(PduInfoPtr->SduDataPtr);
        xcp_session.pending = TRUE;
        send                = TRUE;
    }
    else
    {
        /* Ignore unconnected, busy and non-fixed-DLC packets. */
    }
    SchM_Exit_Xcp_XCP_STATE();

    /* DET and PduR may call out. Publish pending before leaving XCP_STATE. */
    Xcp_Prv_Report(XCP_SID_RX_INDICATION, error);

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
