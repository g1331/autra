/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_GeneralTypes.h
 *  @module    Can  (MCAL)
 *  @brief     R24-11 Can Driver public types for the bounded host profile.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CAN_GENERALTYPES_H
#define CAN_GENERALTYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_Version.h"
#include "ComStack_Types.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Can_GeneralTypes.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Can_GeneralTypes.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Can_GeneralTypes.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** SWS_Can_00039: Can_Write found the transmit object occupied. */
#define CAN_BUSY 0x02u
/** SWS_Can_91020: an already received frame was overwritten before CanIf took it. */
#define CAN_E_DATALOST 0x01u

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** SWS_Can_00416; CAN identifier with width and FD flags. */
typedef uint32 Can_IdType;

/** SWS_Can_00429 */
typedef uint16 Can_HwHandleType;

/** SWS_CAN_00496 */
typedef struct
{
    Can_IdType       CanId;        /**< Received CAN identifier. */
    Can_HwHandleType Hoh;          /**< Receive hardware object handle. */
    uint8            ControllerId; /**< Abstract CanIf controller identifier. */
} Can_HwType;

/** SWS_Can_00415 */
typedef struct
{
    PduIdType  swPduHandle; /**< Software PDU handle for confirmation routing. */
    uint8      length;      /**< Number of valid payload bytes. */
    Can_IdType id;          /**< Encoded CAN identifier. */
    uint8     *sdu;         /**< Caller-owned payload buffer. */
} Can_PduType;

/** SWS_Can_91013 */
typedef enum
{
    CAN_CS_UNINIT  = 0x00, /**< Driver is not initialized. */
    CAN_CS_STARTED = 0x01, /**< Controller accepts frame traffic. */
    CAN_CS_STOPPED = 0x02, /**< Controller is stopped. */
    CAN_CS_SLEEP   = 0x03  /**< Logical sleep state of this host controller. */
} Can_ControllerStateType;

/** SWS_Can_91003; the virtual controller never reports CAN_ERRORSTATE_PASSIVE. */
typedef enum
{
    CAN_ERRORSTATE_ACTIVE  = 0, /**< Controller can communicate normally. */
    CAN_ERRORSTATE_PASSIVE = 1, /**< Controller does not send active error frames. */
    CAN_ERRORSTATE_BUSOFF  = 2  /**< Controller does not participate on the bus. */
} Can_ErrorStateType;

/** SWS_CanTrcv_00163: operating modes of the CAN transceiver driver. */
typedef enum
{
    CANTRCV_TRCVMODE_NORMAL  = 0x00, /**< Full bus communication enabled. */
    CANTRCV_TRCVMODE_SLEEP   = 0x01, /**< Low-power sleep mode with wakeup monitoring. */
    CANTRCV_TRCVMODE_STANDBY = 0x02  /**< Standby mode; allows transition to SLEEP or NORMAL. */
} CanTrcv_TrcvModeType;

/** SWS_CanTrcv_00164: wakeup notification mode control for a CAN transceiver channel. */
typedef enum
{
    CANTRCV_WUMODE_ENABLE  = 0x00, /**< Enable notification of bus wakeup events. */
    CANTRCV_WUMODE_DISABLE = 0x01, /**< Disable notification and latch wakeup events. */
    CANTRCV_WUMODE_CLEAR   = 0x02  /**< Clear a stored wakeup event on the channel. */
} CanTrcv_TrcvWakeupModeType;

/** SWS_CanTrcv_00165: detected wakeup reason of a CAN transceiver channel. */
typedef enum
{
    CANTRCV_WU_ERROR         = 0x00, /**< Wakeup reason could not be detected due to error. */
    CANTRCV_WU_NOT_SUPPORTED = 0x01, /**< Transceiver does not report wakeup reasons. */
    CANTRCV_WU_BY_BUS        = 0x02, /**< Bus activity caused the wakeup. */
    CANTRCV_WU_INTERNALLY    = 0x03, /**< ECU requested NORMAL mode internally. */
    CANTRCV_WU_RESET         = 0x04, /**< ECU reset caused initialization. */
    CANTRCV_WU_POWER_ON      = 0x05, /**< Power-on reset caused initialization. */
    CANTRCV_WU_BY_PIN        = 0x06, /**< Local wakeup pin triggered wakeup. */
    CANTRCV_WU_BY_SYSERR     = 0x07  /**< Hardware system error triggered wakeup. */
} CanTrcv_TrcvWakeupReasonType;

#endif
