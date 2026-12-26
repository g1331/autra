/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanSM.h
 *  @module    CanSM  (BSW / Communication)
 *  @brief     CAN state management and network recovery configuration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANSM_H
#define CANSM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanSM_Version.h"
#include "Std_Types.h"
#include "CanIf.h"
#include "Dem_Types.h"
#include "Rte_ComM_Type.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "CanSM.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanSM.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanSM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANIF_AR_RELEASE_MAJOR_VERSION) || !defined(CANIF_AR_RELEASE_MINOR_VERSION)
#error "CanSM.h -> CanIf.h: missing AUTOSAR release"
#elif (CANIF_AR_RELEASE_MAJOR_VERSION != 4U) || (CANIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.h -> CanIf.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "CanSM.h -> Dem_Types.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.h -> Dem_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "CanSM.h -> Rte_ComM_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.h -> Rte_ComM_Type.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanSM.h -> CanSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM.h -> CanSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** CanSM bus state indication (SWS_CanSM_00598). */
typedef enum
{
    CANSM_BSWM_NO_COMMUNICATION,     /**< Controller and data path unavailable. */
    CANSM_BSWM_SILENT_COMMUNICATION, /**< Receive only. */
    CANSM_BSWM_FULL_COMMUNICATION,   /**< Receive and transmit enabled. */
    CANSM_BSWM_BUS_OFF,              /**< Controller undergoing bus-off recovery. */
    CANSM_BSWM_CHANGE_BAUDRATE       /**< Reserved for baud-rate changes. */
} CanSM_BswMCurrentStateType;

/** Standard Dem event status provider when a monitored network is selected. */
typedef Std_ReturnType (*CanSM_ReportEventType)(Dem_EventIdType EventId, Dem_EventStatusType EventStatus);

/** Non-PN CanIf binding. The abstract handle is unique across networks. */
typedef struct
{
    uint8 id;                                                                              /**< CanSMTransceiverId. */
    Std_ReturnType (*set_mode)(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode); /**< CanIf_SetTrcvMode. */
} CanSM_TransceiverType;

/** One CAN network with a slice of the controller table. Timing is expressed in main periods. */
typedef struct
{
    NetworkHandleType     network;         /**< CanSMComMNetworkHandleRef handle. */
    uint16                first;           /**< First index in the controller table. */
    uint16                count;           /**< Number of controllers in this network. */
    uint8                 l2_threshold;    /**< First consecutive bus-off count that selects L2. */
    uint32                l1_time;         /**< CanSMBorTimeL1. */
    uint32                l2_time;         /**< CanSMBorTimeL2. */
    uint32                tx_ensured_time; /**< CanSMBorTimeTxEnsured. */
    Dem_EventIdType       bus_off_event;   /**< CANSM_E_BUS_OFF or 0 if unconfigured. */
    CanSM_ReportEventType report;          /**< Dem_SetEventStatus when an event is configured. */
    Dem_EventIdType       timeout_event;   /**< Optional request timeout event. */
    boolean               polling;         /**< Use real Tx confirmation instead of TxEnsured. */
    void (*delay)(NetworkHandleType network, uint8 *delayCyclesPtr); /**< Optional extra BOR ticks. */
    const CanSM_TransceiverType *transceiver;                        /**< NULL selects SWS_CanSM_00560 bypass. */
} CanSM_NetworkType;

/** Selected immutable network and time configuration. */
typedef struct
{
    const CanSM_NetworkType *networks;      /**< Distinct networks. */
    uint16                   network_count; /**< Number of configured networks. */
    const uint8             *controllers;   /**< CanIf handles grouped by network. */
    uint32                   retry_ticks;   /**< Wait for a mode indication in main cycles. */
    uint8                    retry_max;     /**< Allowed repetitions before reporting timeout. */
} CanSM_ConfigType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define CANSM_START_SEC_CODE
#include "CanSM_MemMap.h"

/** Select the configuration and initialize networks to No Communication.
 * @param[in] ConfigPtr Generated configuration.
 * @par Return
 * None.
 * Preconditions: Static ECU startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Retained for the initialized lifetime.
 */
CANSM_SEC_CODE void CanSM_Init(const CanSM_ConfigType *ConfigPtr);

/** Request a network mode for the next state machine step.
 * @param[in] network Configured ComM channel handle.
 * @param[in] comm_mode Requested NO, SILENT or FULL mode.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE Std_ReturnType CanSM_RequestComMode(NetworkHandleType network, ComM_ModeType comm_mode);

/** Read the current indicated communication mode.
 * @param[in] network Configured ComM channel handle.
 * @param[out] comm_mode_ptr Current mode on success.
 * @return E_OK if written, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE Std_ReturnType CanSM_GetCurrentComMode(NetworkHandleType network, ComM_ModeType *comm_mode_ptr);

/** Notify a completed CanIf mode request (SWS_CanSM_00399).
 * @param[in] TransceiverId Abstract CanIf handle.
 * @param[in] TransceiverMode Reached mode.
 * @par Return
 * None.
 * Preconditions: Initialized network.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_TransceiverModeIndication(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode);

/** Validate a wake flag completion (SWS_CanSM_00416). Non-PN networks never wait for one.
 * @param[in] Transceiver Abstract CanIf handle.
 * @par Return
 * None.
 * Preconditions: Initialized network.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_CheckTransceiverWakeFlagIndication(uint8 Transceiver);

/** Record bus-off after CanIf has blocked transmission.
 * @param[in] ControllerId Configured abstract CanIf controller.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: CanIf callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_ControllerBusOff(uint8 ControllerId);

/** Record the current controller mode after a transition.
 * @param[in] ControllerId Configured abstract CanIf controller.
 * @param[in] ControllerMode Controller state indicated by CanIf.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: CanIf callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_ControllerModeIndication(uint8 ControllerId, Can_ControllerStateType ControllerMode);

/** Read the count of consecutive bus-off incidents in the current recovery.
 * @param[in] network Configured ComM channel handle.
 * @param[out] count Saturating consecutive count, written on success.
 * @return E_OK if written, E_NOT_OK otherwise.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: reentrant.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE Std_ReturnType CanSM_GetBusOffCount(NetworkHandleType network, uint8 *count);

/** Release the configuration once all networks have completed shutdown.
 * @par Return
 * None.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_DeInit(void);

/** Request a baud rate change in full communication.
 * @param[in] Network Configured ComM network handle.
 * @param[in] BaudRateConfigID Configured baud rate identifier.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE Std_ReturnType CanSM_SetBaudrate(NetworkHandleType Network, uint16 BaudRateConfigID);

/** Change online PDU paths to passive operation or restore them.
 * @param[in] CanSM_Passive TRUE to suppress physical transmission.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE Std_ReturnType CanSM_SetEcuPassive(boolean CanSM_Passive);

/** Schedule a controller restart for a transmit timeout.
 * @param[in] Channel ComM network with a transmit timeout.
 * @par Return
 * None.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_TxTimeoutException(NetworkHandleType Channel);

/** Forward controller PN availability to CanNm when configured.
 * @param[in] ControllerId Abstract CanIf controller.
 * @par Return
 * None.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CANSM_SEC_CODE void CanSM_ConfirmCtrlPnAvailability(uint8 ControllerId);

#define CANSM_STOP_SEC_CODE
#include "CanSM_MemMap.h"

#endif
