/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm.h
 *  @module    Pwm  (MCAL)
 *  @brief     Pulse Width Modulation (Pwm) MCAL driver interface (R24-11
 *             SWS_PWMDriver).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef PWM_H
#define PWM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Pwm_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PWM_AR_RELEASE_MAJOR_VERSION) || !defined(PWM_AR_RELEASE_MINOR_VERSION)
#error "Pwm.h -> Pwm_Version.h: missing AUTOSAR release"
#elif (PWM_AR_RELEASE_MAJOR_VERSION != 4U) || (PWM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.h -> Pwm_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Pwm.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Pwm.h -> Pwm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.h -> Pwm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_Pwm_20002 / SWS_Pwm_50002). */
#define PWM_E_INIT_FAILED         0x10u /**< Pwm_Init called with invalid configuration. */
#define PWM_E_UNINIT              0x11u /**< API service called prior to Pwm_Init. */
#define PWM_E_PARAM_CHANNEL       0x12u /**< Invalid PWM channel identifier passed. */
#define PWM_E_PERIOD_UNCHANGEABLE 0x13u /**< Period change requested on fixed-period channel. */
#define PWM_E_ALREADY_INITIALIZED 0x14u /**< Pwm_Init called while already initialized. */
#define PWM_E_PARAM_POINTER       0x15u /**< NULL pointer passed to Pwm_GetVersionInfo. */

/* Standard AUTOSAR duty cycle scaling bounds (SWS_Pwm_00059). */
#define PWM_DUTY_MIN 0x0000u /**< 0% duty cycle. */
#define PWM_DUTY_MAX 0x8000u /**< 100% duty cycle. */

/* Static driver capacity bound. */
#define PWM_MAX_CHANNELS 16u /**< Maximum configured PWM channels. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Numeric identifier of a PWM channel (SWS_Pwm_00106). */
typedef uint16 Pwm_ChannelType;

/** Period value of a PWM channel in configured timer ticks (SWS_Pwm_00107). */
typedef uint32 Pwm_PeriodType;

/** Output logic level of a PWM channel (SWS_Pwm_00108). */
typedef enum
{
    PWM_LOW  = 0u, /**< Low output level. */
    PWM_HIGH = 1u  /**< High output level. */
} Pwm_OutputStateType;

/** Period mutability class of a PWM channel (SWS_Pwm_00110). */
typedef enum
{
    PWM_VARIABLE_PERIOD      = 0u, /**< Period and duty cycle can both be updated. */
    PWM_FIXED_PERIOD         = 1u, /**< Only duty cycle can be updated. */
    PWM_FIXED_PERIOD_SHIFTED = 2u  /**< Fixed period with phase shift (unsupported). */
} Pwm_ChannelClassType;

/** Immutable configuration descriptor for one PWM channel. */
typedef struct
{
    Pwm_ChannelType      channel_id;         /**< Configured PwmChannelId. */
    Pwm_ChannelClassType channel_class;      /**< PWM_VARIABLE_PERIOD or PWM_FIXED_PERIOD. */
    Pwm_PeriodType       default_period;     /**< Initial period in ticks applied by Pwm_Init. */
    uint16               default_duty_cycle; /**< Initial duty cycle in [0x0000..0x8000]. */
    Pwm_OutputStateType  polarity;           /**< Active phase output polarity (PWM_LOW/PWM_HIGH). */
    Pwm_OutputStateType  idle_state;         /**< Idle output level applied on SetOutputToIdle. */
} Pwm_ChannelConfigType;

/** Immutable driver configuration set passed to Pwm_Init (SWS_Pwm_00111). */
typedef struct
{
    const Pwm_ChannelConfigType *channels;                /**< Array of channel_count channel descriptors. */
    uint16                       channel_count;           /**< Number of configured channels (1..PWM_MAX_CHANNELS). */
    boolean                      dev_error_detect;        /**< TRUE when PwmDevErrorDetect is enabled. */
    boolean                      deinit_api;              /**< TRUE when PwmDeInitApi is enabled. */
    boolean                      set_duty_cycle_api;      /**< TRUE when PwmSetDutyCycle is enabled. */
    boolean                      set_period_and_duty_api; /**< TRUE when PwmSetPeriodAndDuty is enabled. */
    boolean                      set_output_to_idle_api;  /**< TRUE when PwmSetOutputToIdle is enabled. */
    boolean                      get_output_state_api;    /**< TRUE when PwmGetOutputState is enabled. */
    boolean                      version_info_api;        /**< TRUE when PwmVersionInfoApi is enabled. */
} Pwm_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

/** Initialize the PWM driver and apply default period and duty cycle per channel (SWS_Pwm_00095).
 * @param[in] ConfigPtr Immutable driver configuration borrowed until Pwm_DeInit.
 * @par Return
 * None.
 * Preconditions: Driver is uninitialized and ConfigPtr is valid.
 * Context: Startup, outside PWM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Driver borrows ConfigPtr until Pwm_DeInit.
 */
PWM_SEC_CODE void Pwm_Init(const Pwm_ConfigType *ConfigPtr);

/** De-initialize the PWM driver and place all channels into idle state (SWS_Pwm_00096).
 * @par Return
 * None.
 * Preconditions: Driver is initialized.
 * Context: Shutdown, outside PWM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases borrowed configuration pointer.
 */
PWM_SEC_CODE void Pwm_DeInit(void);

/** Return the version information of the Pwm module (SWS_Pwm_00103).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after Pwm_Init.
 * Context: Any context outside PWM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
PWM_SEC_CODE void Pwm_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Update the duty cycle of a PWM channel (SWS_Pwm_00097).
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @param[in] DutyCycle Scaled duty cycle (0x0000 = 0%, 0x8000 = 100%).
 * @par Return
 * None.
 * Preconditions: Driver initialized and ChannelNumber is configured.
 * Context: Task or ISR outside PWM exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
PWM_SEC_CODE void Pwm_SetDutyCycle(Pwm_ChannelType ChannelNumber, uint16 DutyCycle);

/** Update both the period and duty cycle of a variable-period PWM channel (SWS_Pwm_00098).
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @param[in] Period New period in ticks (0u forces idle output).
 * @param[in] DutyCycle Scaled duty cycle (0x0000 = 0%, 0x8000 = 100%).
 * @par Return
 * None.
 * Preconditions: Driver initialized and channel class is PWM_VARIABLE_PERIOD.
 * Context: Task or ISR outside PWM exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
PWM_SEC_CODE void Pwm_SetPeriodAndDuty(Pwm_ChannelType ChannelNumber, Pwm_PeriodType Period, uint16 DutyCycle);

/** Immediately force a PWM channel output to its configured idle state (SWS_Pwm_00099).
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @par Return
 * None.
 * Preconditions: Driver initialized and ChannelNumber is configured.
 * Context: Task or ISR outside PWM exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
PWM_SEC_CODE void Pwm_SetOutputToIdle(Pwm_ChannelType ChannelNumber);

/** Read the current effective output state of a PWM channel (SWS_Pwm_00100).
 * @param[in] ChannelNumber Configured numeric PWM channel identifier.
 * @return Current Pwm_OutputStateType (PWM_LOW when uninitialized or invalid channel).
 * Preconditions: Driver initialized and ChannelNumber is configured.
 * Context: Task or ISR outside PWM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
PWM_SEC_CODE Pwm_OutputStateType Pwm_GetOutputState(Pwm_ChannelType ChannelNumber);

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"

#endif
