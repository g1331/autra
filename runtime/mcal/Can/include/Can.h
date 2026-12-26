/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can.h
 *  @module    Can  (MCAL)
 *  @brief     R24-11 Can Driver services for one polled CAN controller on the
 *             host.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CAN_H
#define CAN_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_Version.h"
#include "Can_GeneralTypes.h"
#include "Can_CfgTypes.h"
#include "Std_Types.h"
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
#error "Can.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Can.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Can.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Can.h -> Can_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Can.h -> Can_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define CAN_SID_MAIN_FUNCTION_READ 0x08u /**< SWS_Can_00226: service ID. */

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"

/** Initialize the driver and set the controller to STOPPED (SWS_Can_00259).
 * @param[in] Config Host controller configuration; NULL or a missing synchronous sink is ignored.
 * @par Return
 * None.
 * Preconditions: driver UNINIT; a repeated call leaves the initialized state unchanged.
 * Context: task, outside any Can callback; not inside the CAN_STATE area.
 * Reentrancy: non reentrant.
 * Ownership: the configuration must stay valid until Can_DeInit.
 */
CAN_SEC_CODE void Can_Init(const Can_ConfigType *Config);

/** De-initialize the driver and return the controller to UNINIT (SWS_Can_91010).
 * @par Return
 * None.
 * Preconditions: driver initialized and controller not STARTED; otherwise the call is ignored.
 * Context: task; not inside the CAN_STATE area.
 * Reentrancy: non reentrant.
 * Ownership: pending transmissions and indications are cancelled.
 */
CAN_SEC_CODE void Can_DeInit(void);

/** Request a software transition of the controller state machine (SWS_Can_00017).
 * @param[in] Controller Driver controller identifier from CanControllerId.
 * @param[in] Transition CAN_CS_STARTED from STOPPED, CAN_CS_STOPPED from any initialized state,
 * CAN_CS_SLEEP from STOPPED or SLEEP.
 * @return E_OK when accepted; the completed state is indicated by Can_MainFunction_Mode.
 * E_NOT_OK for an invalid controller, transition or state, or while an earlier mode or
 * bus-off indication is not yet delivered.
 * Preconditions: driver initialized; otherwise E_NOT_OK.
 * Context: task, including CanIf callbacks; not inside the CAN_STATE area.
 * Reentrancy: non reentrant.
 * Ownership: none.
 */
CAN_SEC_CODE Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);

/** Read the controller state (SWS_Can_91015).
 * @param[in] Controller Driver controller identifier from CanControllerId.
 * @param[out] ControllerModePtr Receives STARTED, STOPPED or SLEEP.
 * @return E_OK when read; E_NOT_OK for an invalid controller or a NULL pointer.
 * Preconditions: driver initialized; otherwise E_NOT_OK and the output is unchanged.
 * Context: task or callback; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: the output is written only on E_OK.
 */
CAN_SEC_CODE Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);

/** Read the controller error state (SWS_Can_91008).
 * @param[in] ControllerId Driver controller identifier from CanControllerId.
 * @param[out] ErrorStatePtr Receives ACTIVE or BUSOFF; the virtual controller has no error-passive
 * state.
 * @return E_OK when read; E_NOT_OK for an invalid controller or a NULL pointer.
 * Preconditions: driver initialized; otherwise E_NOT_OK and the output is unchanged.
 * Context: task or callback; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: the output is written only on E_OK.
 */
CAN_SEC_CODE Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);

/** Query the Rx error counter, which the virtual controller does not have (SWS_Can_00511).
 * @param[in] ControllerId Driver controller identifier.
 * @param[out] RxErrorCounterPtr Unchanged.
 * @return E_NOT_OK: the counter is not available.
 * Preconditions: none.
 * Context: any; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: the output is never written.
 */
CAN_SEC_CODE Std_ReturnType Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr);

/** Query the Tx error counter, which the virtual controller does not have (SWS_Can_00516).
 * @param[in] ControllerId Driver controller identifier.
 * @param[out] TxErrorCounterPtr Unchanged.
 * @return E_NOT_OK: the counter is not available.
 * Preconditions: none.
 * Context: any; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: the output is never written.
 */
CAN_SEC_CODE Std_ReturnType Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr);

/** Count one nested disable of the controller interrupts; the polled controller uses none.
 * @param[in] Controller Driver controller identifier; other values are ignored.
 * @par Return
 * None.
 * Preconditions: driver initialized; otherwise the call is ignored.
 * Context: any; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: none.
 */
CAN_SEC_CODE void Can_DisableControllerInterrupts(uint8 Controller);

/** Undo one counted disable; no action when none is outstanding (SWS_Can_00208).
 * @param[in] Controller Driver controller identifier; other values are ignored.
 * @par Return
 * None.
 * Preconditions: driver initialized; otherwise the call is ignored.
 * Context: any; not inside the CAN_STATE area.
 * Reentrancy: reentrant.
 * Ownership: none.
 */
CAN_SEC_CODE void Can_EnableControllerInterrupts(uint8 Controller);

/** Check for a bus wakeup; the selected controller has no wakeup support.
 * @param[in] Controller Driver controller identifier.
 * @return E_NOT_OK: no wakeup can be detected.
 * Preconditions: none.
 * Context: any; not inside the CAN_STATE area.
 * Reentrancy: non reentrant.
 * Ownership: none.
 */
CAN_SEC_CODE static inline Std_ReturnType
Can_CheckWakeup(uint8 Controller)
{
    (void)Controller;
    return E_NOT_OK;
}

/** Copy one L-PDU into the transmit object without waiting for output (SWS_Can_00212).
 * @param[in] Hth Configured hardware transmit handle.
 * @param[in] PduInfo Caller-owned L-SDU of up to 8 Classical or 64 FD bytes. Without valid FD
 * configuration the FD bit is ignored (SWS_Can_00486).
 * @return E_OK when copied; CAN_BUSY while the transmit object holds an earlier request;
 * E_NOT_OK for an invalid handle, pointer, identifier, length or controller state.
 * Preconditions: driver initialized and controller STARTED; otherwise E_NOT_OK.
 * Context: task or callback; not inside the CAN_STATE area.
 * Reentrancy: reentrant; a concurrent call for the occupied handle returns CAN_BUSY.
 * Ownership: the SDU is copied before return and not kept.
 */
CAN_SEC_CODE Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);

/** Apply a supported baud rate while stopped.
 * @param[in] Controller Driver controller handle.
 * @param[in] BaudRateConfigID Configured baud rate identifier.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CAN_SEC_CODE Std_ReturnType Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID);

#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"

#endif
