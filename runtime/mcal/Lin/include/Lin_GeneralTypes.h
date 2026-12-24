/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Lin_GeneralTypes.h
 *  @module    Lin  (MCAL)
 *  @brief     Shared LIN general types (SWS_Lin_00228 and SWS_LinTrcv_00168).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LIN_GENERALTYPES_H
#define LIN_GENERALTYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Lin_Version.h"
#include "Std_Types.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Lin_GeneralTypes.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_GeneralTypes.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Protected LIN frame identifier (6-bit ID plus P0/P1 parity bits, 0..0xFE). */
typedef uint8 Lin_FramePidType;

/** LIN frame data length in bytes (1..8). */
typedef uint8 Lin_FrameDlType;

/** Checksum calculation model for a LIN frame (SWS_Lin_00229). */
typedef enum
{
    LIN_ENHANCED_CS = 0u, /**< Enhanced checksum over PID and data bytes. */
    LIN_CLASSIC_CS  = 1u  /**< Classic checksum over data bytes only. */
} Lin_FrameCsModelType;

/** Direction of the LIN frame response relative to this node (SWS_Lin_00230). */
typedef enum
{
    LIN_FRAMERESPONSE_TX     = 0u, /**< Response is transmitted by this node. */
    LIN_FRAMERESPONSE_RX     = 1u, /**< Response is received by this node. */
    LIN_FRAMERESPONSE_IGNORE = 2u  /**< Response belongs to other nodes and is ignored. */
} Lin_FrameResponseType;

/** LIN frame descriptor passed from LinIf to Lin_SendFrame (SWS_Lin_00232). */
typedef struct
{
    Lin_FramePidType      Pid;    /**< Protected identifier with parity bits. */
    Lin_FrameCsModelType  Cs;     /**< Checksum model (enhanced or classic). */
    Lin_FrameResponseType Drc;    /**< Frame response direction. */
    Lin_FrameDlType       Dl;     /**< Payload length in bytes (1..8). */
    uint8                *SduPtr; /**< Borrowed payload buffer (required for TX). */
} Lin_PduType;

/** LIN channel and frame operation status returned by Lin_GetStatus (SWS_Lin_00233). */
typedef enum
{
    LIN_NOT_OK          = 0u, /**< Development or runtime error occurred. */
    LIN_TX_OK           = 1u, /**< Successful frame transmission. */
    LIN_TX_BUSY         = 2u, /**< Ongoing transmission of header or response. */
    LIN_TX_HEADER_ERROR = 3u, /**< Erroneous header transmission or parity failure. */
    LIN_TX_ERROR        = 4u, /**< Erroneous response transmission. */
    LIN_RX_OK           = 5u, /**< Correct response received. */
    LIN_RX_BUSY         = 6u, /**< Ongoing response reception. */
    LIN_RX_ERROR        = 7u, /**< Framing, overrun, or checksum error in reception. */
    LIN_RX_NO_RESPONSE  = 8u, /**< No slave response received. */
    LIN_OPERATIONAL     = 9u, /**< Normal operational state, ready for next header. */
    LIN_CH_SLEEP        = 10u /**< Sleep state with wakeup detection enabled. */
} Lin_StatusType;

/** Slave error notification status (SWS_Lin_91140).
 * MR12 RULE 2.3 VIOLATION: standard shared LIN general type published in Lin_GeneralTypes.h.
 */
typedef enum
{
    LIN_ERR_HEADER       = 0u, /**< Error detected in frame header. */
    LIN_ERR_RESP_STOPBIT = 1u, /**< Framing error in response byte. */
    LIN_ERR_RESP_CHKSUM  = 2u, /**< Checksum mismatch in response. */
    LIN_ERR_RESP_DATABIT = 3u, /**< Monitoring error of transmitted response bit. */
    LIN_ERR_NO_RESP      = 4u, /**< No response received. */
    LIN_ERR_INC_RESP     = 5u  /**< Incomplete response received. */
} Lin_SlaveErrorType;

/** LIN transceiver operating modes (SWS_LinTrcv_00168). */
typedef enum
{
    LINTRCV_TRCV_MODE_NORMAL  = 0u, /**< Transceiver active on bus. */
    LINTRCV_TRCV_MODE_STANDBY = 1u, /**< Low-power standby mode. */
    LINTRCV_TRCV_MODE_SLEEP   = 2u  /**< Low-power sleep mode with wakeup detection. */
} LinTrcv_TrcvModeType;

/** LIN transceiver wakeup notification mode (SWS_LinTrcv_00169). */
typedef enum
{
    LINTRCV_WUMODE_ENABLE  = 0u, /**< Enable wakeup notifications. */
    LINTRCV_WUMODE_DISABLE = 1u, /**< Disable wakeup notifications. */
    LINTRCV_WUMODE_CLEAR   = 2u  /**< Clear latched wakeup event. */
} LinTrcv_TrcvWakeupModeType;

/** LIN transceiver wakeup reason reported by LinTrcv_GetBusWuReason (SWS_LinTrcv_00170). */
typedef enum
{
    LINTRCV_WU_ERROR         = 0u, /**< Wakeup reason could not be determined. */
    LINTRCV_WU_NOT_SUPPORTED = 1u, /**< Hardware does not report wakeup reason. */
    LINTRCV_WU_BY_BUS        = 2u, /**< Bus activity triggered wakeup. */
    LINTRCV_WU_BY_PIN        = 3u, /**< Local wakeup pin triggered wakeup. */
    LINTRCV_WU_INTERNALLY    = 4u, /**< ECU requested NORMAL mode internally. */
    LINTRCV_WU_RESET         = 5u, /**< Wakeup followed an ECU reset. */
    LINTRCV_WU_POWER_ON      = 6u  /**< Wakeup followed power-on reset. */
} LinTrcv_TrcvWakeupReasonType;

#endif
