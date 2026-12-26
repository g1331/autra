/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio.c
 *  @module    Dio  (MCAL)
 *  @brief     Digital Input/Output (Dio) MCAL driver implementation.
 *  @details   DIO_STATE serializes access to port latches; DET reporting
 *             always runs outside DIO_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dio_Cbk.h"
#include "Det.h"
#include "SchM_Dio.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Dio.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dio.c -> SchM_Dio.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.c -> SchM_Dio.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define DIO_INSTANCE_ID             0u
#define DIO_VENDOR_ID               0u
#define DIO_ERROR_NONE              0u
#define DIO_SID_READ_CHANNEL        0x00u
#define DIO_SID_WRITE_CHANNEL       0x01u
#define DIO_SID_READ_PORT           0x02u
#define DIO_SID_WRITE_PORT          0x03u
#define DIO_SID_READ_CHANNEL_GROUP  0x04u
#define DIO_SID_WRITE_CHANNEL_GROUP 0x05u
#define DIO_SID_FLIP_CHANNEL        0x11u
#define DIO_SID_GET_VERSION_INFO    0x12u
#define DIO_PORT_BIT_WIDTH          32u

/* ============================================================================
 *  [04] PRIVATE DATA
 * ============================================================================ */

#define DIO_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dio_MemMap.h"
/** Virtual port bit latches indexed by Dio_Config.ports slot; protected by DIO_STATE. */
static Dio_PortLevelType dio_port_levels[DIO_MAX_PORTS] DIO_SEC_VAR_CLEARED;
#define DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dio_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dio.c -> Dio_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.c -> Dio_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [05] PRIVATE FUNCTIONS
 * ============================================================================ */

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

static DIO_SEC_CODE uint32
dio_find_port_slot(Dio_PortType port_id)
{
    uint32 slot = DIO_MAX_PORTS;
    if ((Dio_Config.ports != NULL_PTR) && (Dio_Config.port_count <= DIO_MAX_PORTS))
    {
        for (uint32 i = 0u; i < Dio_Config.port_count; ++i)
        {
            if (Dio_Config.ports[i].port_id == port_id)
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static DIO_SEC_CODE boolean
dio_resolve_channel(Dio_ChannelType channel_id, uint32 *port_slot, uint8 *bit_pos)
{
    boolean found = FALSE;
    if ((Dio_Config.channels != NULL_PTR) && (Dio_Config.channel_count <= DIO_MAX_CHANNELS))
    {
        for (uint32 i = 0u; i < Dio_Config.channel_count; ++i)
        {
            if (Dio_Config.channels[i].channel_id == channel_id)
            {
                const uint32 slot = dio_find_port_slot(Dio_Config.channels[i].port_id);
                const uint8  bit  = Dio_Config.channels[i].bit_position;
                if ((slot < DIO_MAX_PORTS) && (bit < DIO_PORT_BIT_WIDTH))
                {
                    *port_slot = slot;
                    *bit_pos   = bit;
                    found      = TRUE;
                }
                break;
            }
        }
    }
    return found;
}

static DIO_SEC_CODE void
dio_report_det(uint8 api_id, uint8 error_id)
{
    if ((Dio_Config.dev_error_detect == TRUE) && (error_id != DIO_ERROR_NONE))
    {
        (void)Det_ReportError(DIO_MODULE_ID, DIO_INSTANCE_ID, api_id, error_id);
    }
}

static DIO_SEC_CODE boolean
dio_valid_group(const Dio_ChannelGroupType *group, uint32 *port_slot)
{
    boolean ok = FALSE;
    if ((group != NULL_PTR) && (group->mask != 0u) && (group->offset < DIO_PORT_BIT_WIDTH))
    {
        const uint32 slot = dio_find_port_slot(group->port);
        if (slot < DIO_MAX_PORTS)
        {
            *port_slot = slot;
            ok         = TRUE;
        }
    }
    return ok;
}

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

DIO_SEC_CODE void
Dio_GetVersionInfo(Std_VersionInfoType *VersionInfo)
{
    if (VersionInfo == NULL_PTR)
    {
        dio_report_det(DIO_SID_GET_VERSION_INFO, DIO_E_PARAM_POINTER);
    }
    else
    {
        VersionInfo->vendorID         = DIO_VENDOR_ID;
        VersionInfo->moduleID         = DIO_MODULE_ID;
        VersionInfo->sw_major_version = DIO_SW_MAJOR_VERSION;
        VersionInfo->sw_minor_version = DIO_SW_MINOR_VERSION;
        VersionInfo->sw_patch_version = DIO_SW_PATCH_VERSION;
    }
}

DIO_SEC_CODE Dio_LevelType
Dio_ReadChannel(Dio_ChannelType ChannelId)
{
    Dio_LevelType level     = STD_LOW;
    uint32        port_slot = DIO_MAX_PORTS;
    uint8         bit_pos   = 0u;
    if (dio_resolve_channel(ChannelId, &port_slot, &bit_pos) == FALSE)
    {
        dio_report_det(DIO_SID_READ_CHANNEL, DIO_E_PARAM_INVALID_CHANNEL_ID);
    }
    else
    {
        const uint32 bit_mask = UINT32_C(1) << (uint32)bit_pos;
        SchM_Enter_Dio_DIO_STATE();
        if ((dio_port_levels[port_slot] & bit_mask) != 0u)
        {
            level = STD_HIGH;
        }
        SchM_Exit_Dio_DIO_STATE();
    }
    return level;
}

DIO_SEC_CODE void
Dio_WriteChannel(Dio_ChannelType ChannelId, Dio_LevelType Level)
{
    uint32 port_slot = DIO_MAX_PORTS;
    uint8  bit_pos   = 0u;
    if (dio_resolve_channel(ChannelId, &port_slot, &bit_pos) == FALSE)
    {
        dio_report_det(DIO_SID_WRITE_CHANNEL, DIO_E_PARAM_INVALID_CHANNEL_ID);
    }
    else
    {
        const uint32 bit_mask = UINT32_C(1) << (uint32)bit_pos;
        SchM_Enter_Dio_DIO_STATE();
        if (Level == STD_LOW)
        {
            dio_port_levels[port_slot] &= ~bit_mask;
        }
        else
        {
            dio_port_levels[port_slot] |= bit_mask;
        }
        SchM_Exit_Dio_DIO_STATE();
    }
}

DIO_SEC_CODE Dio_LevelType
Dio_FlipChannel(Dio_ChannelType ChannelId)
{
    Dio_LevelType level     = STD_LOW;
    uint32        port_slot = DIO_MAX_PORTS;
    uint8         bit_pos   = 0u;
    if (dio_resolve_channel(ChannelId, &port_slot, &bit_pos) == FALSE)
    {
        dio_report_det(DIO_SID_FLIP_CHANNEL, DIO_E_PARAM_INVALID_CHANNEL_ID);
    }
    else
    {
        const uint32 bit_mask = UINT32_C(1) << (uint32)bit_pos;
        SchM_Enter_Dio_DIO_STATE();
        dio_port_levels[port_slot] ^= bit_mask;
        if ((dio_port_levels[port_slot] & bit_mask) != 0u)
        {
            level = STD_HIGH;
        }
        SchM_Exit_Dio_DIO_STATE();
    }
    return level;
}

DIO_SEC_CODE Dio_PortLevelType
Dio_ReadPort(Dio_PortType PortId)
{
    Dio_PortLevelType level     = 0u;
    const uint32      port_slot = dio_find_port_slot(PortId);
    if (port_slot >= DIO_MAX_PORTS)
    {
        dio_report_det(DIO_SID_READ_PORT, DIO_E_PARAM_INVALID_PORT_ID);
    }
    else
    {
        SchM_Enter_Dio_DIO_STATE();
        level = dio_port_levels[port_slot];
        SchM_Exit_Dio_DIO_STATE();
    }
    return level;
}

DIO_SEC_CODE void
Dio_WritePort(Dio_PortType PortId, Dio_PortLevelType Level)
{
    const uint32 port_slot = dio_find_port_slot(PortId);
    if (port_slot >= DIO_MAX_PORTS)
    {
        dio_report_det(DIO_SID_WRITE_PORT, DIO_E_PARAM_INVALID_PORT_ID);
    }
    else
    {
        SchM_Enter_Dio_DIO_STATE();
        dio_port_levels[port_slot] = Level;
        SchM_Exit_Dio_DIO_STATE();
    }
}

DIO_SEC_CODE Dio_PortLevelType
Dio_ReadChannelGroup(const Dio_ChannelGroupType *ChannelGroupIdPtr)
{
    Dio_PortLevelType value     = 0u;
    uint32            port_slot = DIO_MAX_PORTS;
    if (dio_valid_group(ChannelGroupIdPtr, &port_slot) == FALSE)
    {
        dio_report_det(DIO_SID_READ_CHANNEL_GROUP, DIO_E_PARAM_INVALID_GROUP);
    }
    else
    {
        SchM_Enter_Dio_DIO_STATE();
        const Dio_PortLevelType raw = dio_port_levels[port_slot];
        SchM_Exit_Dio_DIO_STATE();
        value = (raw & ChannelGroupIdPtr->mask) >> (uint32)ChannelGroupIdPtr->offset;
    }
    return value;
}

DIO_SEC_CODE void
Dio_WriteChannelGroup(const Dio_ChannelGroupType *ChannelGroupIdPtr, Dio_PortLevelType Level)
{
    uint32 port_slot = DIO_MAX_PORTS;
    if (dio_valid_group(ChannelGroupIdPtr, &port_slot) == FALSE)
    {
        dio_report_det(DIO_SID_WRITE_CHANNEL_GROUP, DIO_E_PARAM_INVALID_GROUP);
    }
    else
    {
        const uint32 shifted   = (Level << (uint32)ChannelGroupIdPtr->offset) & ChannelGroupIdPtr->mask;
        const uint32 keep_mask = ~ChannelGroupIdPtr->mask;
        SchM_Enter_Dio_DIO_STATE();
        dio_port_levels[port_slot] = (dio_port_levels[port_slot] & keep_mask) | shifted;
        SchM_Exit_Dio_DIO_STATE();
    }
}

DIO_SEC_CODE Std_ReturnType
Dio_SetVirtualChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType Level)
{
    Std_ReturnType status    = E_NOT_OK;
    uint32         port_slot = DIO_MAX_PORTS;
    uint8          bit_pos   = 0u;
    if (dio_resolve_channel(ChannelId, &port_slot, &bit_pos) == TRUE)
    {
        const uint32 bit_mask = UINT32_C(1) << (uint32)bit_pos;
        SchM_Enter_Dio_DIO_STATE();
        if (Level == STD_LOW)
        {
            dio_port_levels[port_slot] &= ~bit_mask;
        }
        else
        {
            dio_port_levels[port_slot] |= bit_mask;
        }
        SchM_Exit_Dio_DIO_STATE();
        status = E_OK;
    }
    return status;
}

DIO_SEC_CODE Std_ReturnType
Dio_GetVirtualChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType *LevelPtr)
{
    Std_ReturnType status    = E_NOT_OK;
    uint32         port_slot = DIO_MAX_PORTS;
    uint8          bit_pos   = 0u;
    if ((LevelPtr != NULL_PTR) && (dio_resolve_channel(ChannelId, &port_slot, &bit_pos) == TRUE))
    {
        const uint32 bit_mask = UINT32_C(1) << (uint32)bit_pos;
        SchM_Enter_Dio_DIO_STATE();
        *LevelPtr = ((dio_port_levels[port_slot] & bit_mask) != 0u) ? STD_HIGH : STD_LOW;
        SchM_Exit_Dio_DIO_STATE();
        status = E_OK;
    }
    return status;
}

DIO_SEC_CODE Std_ReturnType
Dio_SetVirtualPortLevel(Dio_PortType PortId, Dio_PortLevelType Level)
{
    Std_ReturnType status    = E_NOT_OK;
    const uint32   port_slot = dio_find_port_slot(PortId);
    if (port_slot < DIO_MAX_PORTS)
    {
        SchM_Enter_Dio_DIO_STATE();
        dio_port_levels[port_slot] = Level;
        SchM_Exit_Dio_DIO_STATE();
        status = E_OK;
    }
    return status;
}

DIO_SEC_CODE Std_ReturnType
Dio_GetVirtualPortLevel(Dio_PortType PortId, Dio_PortLevelType *LevelPtr)
{
    Std_ReturnType status    = E_NOT_OK;
    const uint32   port_slot = dio_find_port_slot(PortId);
    if ((LevelPtr != NULL_PTR) && (port_slot < DIO_MAX_PORTS))
    {
        SchM_Enter_Dio_DIO_STATE();
        *LevelPtr = dio_port_levels[port_slot];
        SchM_Exit_Dio_DIO_STATE();
        status = E_OK;
    }
    return status;
}

DIO_SEC_CODE void
Dio_ResetVirtualState(void)
{
    SchM_Enter_Dio_DIO_STATE();
    for (uint32 i = 0u; i < DIO_MAX_PORTS; ++i)
    {
        dio_port_levels[i] = 0u;
    }
    SchM_Exit_Dio_DIO_STATE();
}

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"
