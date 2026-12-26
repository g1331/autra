/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      IoHwAb.h
 *  @module    IoHwAb  (BSW / I/O)
 *  @brief     I/O Hardware Abstraction (IoHwAb) interface mapping logical
 *             signals to Dio, Adc, Pwm.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef IOHWAB_H
#define IOHWAB_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "IoHwAb_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(IOHWAB_AR_RELEASE_MAJOR_VERSION) || !defined(IOHWAB_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.h -> IoHwAb_Version.h: missing AUTOSAR release"
#elif (IOHWAB_AR_RELEASE_MAJOR_VERSION != 4U) || (IOHWAB_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.h -> IoHwAb_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.h -> IoHwAb_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.h -> IoHwAb_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors. */
#define IOHWAB_E_UNINIT        0x01u /**< API service called prior to IoHwAb_Init. */
#define IOHWAB_E_PARAM_CONFIG  0x02u /**< Invalid configuration set passed to IoHwAb_Init. */
#define IOHWAB_E_PARAM_SIGNAL  0x03u /**< Unknown logical signal identifier passed. */
#define IOHWAB_E_PARAM_POINTER 0x04u /**< NULL pointer passed to an IoHwAb API service. */
#define IOHWAB_E_DIRECTION     0x05u /**< Signal direction does not allow the requested service. */
#define IOHWAB_E_UNAVAILABLE   0x06u /**< Bound lower-layer MCAL driver hook is unavailable. */

/* Static capacity bounds for IoHwAb signal tables and stack-local ADC group readouts. */
#define IOHWAB_MAX_SIGNALS            64u /**< Maximum configured logical signals per category. */
#define IOHWAB_MAX_ADC_GROUP_CHANNELS 16u /**< Maximum channels per mapped ADC group readout. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Logical IoHwAb signal handle passed by SWC ports and RTE port-defined arguments. */
typedef uint16 IoHwAb_SignalIdType;

/** Logical digital level exchanged with application SWCs (STD_LOW or STD_HIGH). */
typedef uint8 IoHwAb_LevelType;

/** Logical analog sample value exchanged with application SWCs. */
typedef uint16 IoHwAb_AnalogValueType;

/** Scaled PWM duty cycle exchanged with application SWCs (0x0000 = 0%, 0x8000 = 100%). */
typedef uint16 IoHwAb_DutyCycleType;

/** PWM period in configured timer ticks exchanged with application SWCs. */
typedef uint32 IoHwAb_PeriodType;

/** Direction constraint of a mapped digital IoHwAb signal. */
typedef enum
{
    IOHWAB_INPUT  = 0u, /**< Readable digital input signal. */
    IOHWAB_OUTPUT = 1u  /**< Writable (and readable) digital output signal. */
} IoHwAb_DirectionType;

/** Lower-layer Dio_ReadChannel entry point. */
typedef uint8 (*IoHwAb_DioReadChannelFnType)(uint32 ChannelId);

/** Lower-layer Dio_WriteChannel entry point. */
typedef void (*IoHwAb_DioWriteChannelFnType)(uint32 ChannelId, uint8 Level);

/** Lower-layer Adc_ReadGroup entry point. */
typedef Std_ReturnType (*IoHwAb_AdcReadGroupFnType)(uint16 Group, uint16 *DataBufferPtr);

/** Lower-layer Pwm_SetDutyCycle entry point. */
typedef void (*IoHwAb_PwmSetDutyCycleFnType)(uint16 ChannelNumber, uint16 DutyCycle);

/** Lower-layer Pwm_SetPeriodAndDuty entry point. */
typedef void (*IoHwAb_PwmSetPeriodAndDutyFnType)(uint16 ChannelNumber, uint32 Period, uint16 DutyCycle);

/** Lower-layer Pwm_SetOutputToIdle entry point. */
typedef void (*IoHwAb_PwmSetOutputToIdleFnType)(uint16 ChannelNumber);

/** Static mapping of one logical digital signal to a Dio channel. */
typedef struct
{
    IoHwAb_SignalIdType  signal_id;      /**< Logical digital signal identifier. */
    uint32               dio_channel_id; /**< Target DioChannelId. */
    IoHwAb_DirectionType direction;      /**< IOHWAB_INPUT or IOHWAB_OUTPUT. */
    boolean              active_low;     /**< TRUE to invert physical pin polarity at abstraction. */
} IoHwAb_DigitalSignalConfigType;

/** Static mapping of one logical analog signal to an Adc group and channel index. */
typedef struct
{
    IoHwAb_SignalIdType signal_id;           /**< Logical analog signal identifier. */
    uint16              adc_group_id;        /**< Target AdcGroupId. */
    uint16              channel_index;       /**< Zero-based index inside the group's readout array. */
    uint16              group_channel_count; /**< Total channel count of the mapped Adc group. */
} IoHwAb_AnalogSignalConfigType;

/** Static mapping of one logical PWM actuator signal to a Pwm channel. */
typedef struct
{
    IoHwAb_SignalIdType signal_id;      /**< Logical PWM signal identifier. */
    uint16              pwm_channel_id; /**< Target PwmChannelId. */
} IoHwAb_PwmSignalConfigType;

/** Immutable IoHwAb configuration set passed to IoHwAb_Init. */
typedef struct
{
    const IoHwAb_DigitalSignalConfigType *digital_signals;         /**< Digital mapping array. */
    uint16                                digital_count;           /**< Number of digital mappings. */
    const IoHwAb_AnalogSignalConfigType  *analog_signals;          /**< Analog mapping array. */
    uint16                                analog_count;            /**< Number of analog mappings. */
    const IoHwAb_PwmSignalConfigType     *pwm_signals;             /**< PWM mapping array. */
    uint16                                pwm_count;               /**< Number of PWM mappings. */
    IoHwAb_DioReadChannelFnType           dio_read_channel;        /**< Bound Dio_ReadChannel hook. */
    IoHwAb_DioWriteChannelFnType          dio_write_channel;       /**< Bound Dio_WriteChannel hook. */
    IoHwAb_AdcReadGroupFnType             adc_read_group;          /**< Bound Adc_ReadGroup hook. */
    IoHwAb_PwmSetDutyCycleFnType          pwm_set_duty_cycle;      /**< Bound Pwm_SetDutyCycle hook. */
    IoHwAb_PwmSetPeriodAndDutyFnType      pwm_set_period_and_duty; /**< Bound Pwm_SetPeriodAndDuty. */
    IoHwAb_PwmSetOutputToIdleFnType       pwm_set_output_to_idle;  /**< Bound Pwm_SetOutputToIdle. */
    boolean                               dev_error_detect;        /**< TRUE to report DET errors. */
    boolean                               version_info_api;        /**< TRUE when VersionInfo enabled. */
} IoHwAb_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define IOHWAB_START_SEC_CODE
#include "IoHwAb_MemMap.h"

/** Initialize the I/O Hardware Abstraction module with its signal mapping table.
 * @param[in] ConfigPtr Immutable configuration borrowed until IoHwAb_DeInit.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL and carries consistent table bounds.
 * Context: Startup after MCAL init, outside IoHwAb exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Module borrows ConfigPtr until IoHwAb_DeInit.
 */
IOHWAB_SEC_CODE void IoHwAb_Init(const IoHwAb_ConfigType *ConfigPtr);

/** De-initialize the I/O Hardware Abstraction module and release its configuration pointer.
 * @par Return
 * None.
 * Preconditions: Module is initialized.
 * Context: Shutdown, outside IoHwAb exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases borrowed configuration pointer.
 */
IOHWAB_SEC_CODE void IoHwAb_DeInit(void);

/** Return the version information of the IoHwAb module (SWS_BSW_00051).
 * @param[out] VersionInfoPtr Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after IoHwAb_Init.
 * Context: Any context outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns VersionInfoPtr; no pointer is retained.
 */
IOHWAB_SEC_CODE void IoHwAb_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr);

/** Read a logical digital signal from its mapped Dio channel, applying active_low polarity.
 * @param[in] SignalId Configured logical digital signal identifier.
 * @param[out] Level Caller-owned destination populated with STD_LOW or STD_HIGH on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, NULL pointer, or missing hook.
 * Preconditions: IoHwAb is initialized and SignalId exists in digital_signals.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Level; no pointer is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType IoHwAb_ReadDigital(IoHwAb_SignalIdType SignalId, IoHwAb_LevelType *Level);

/** Write a logical digital output signal to its mapped Dio channel, applying active_low polarity.
 * @param[in] SignalId Configured logical digital output signal identifier.
 * @param[in] Level Target logical level (STD_LOW or STD_HIGH).
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, input-only, or missing hook.
 * Preconditions: IoHwAb is initialized and SignalId is configured as IOHWAB_OUTPUT.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType IoHwAb_WriteDigital(IoHwAb_SignalIdType SignalId, IoHwAb_LevelType Level);

/** Read the latest analog sample for a logical signal from its mapped Adc group and channel index.
 * @param[in] SignalId Configured logical analog signal identifier.
 * @param[out] Value Caller-owned destination populated with the raw sample on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, NULL pointer, or Adc read fail.
 * Preconditions: IoHwAb is initialized and the mapped Adc group has a completed sample.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Value; no pointer is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType IoHwAb_ReadAnalog(IoHwAb_SignalIdType SignalId, IoHwAb_AnalogValueType *Value);

/** Update the duty cycle of a logical PWM actuator signal on its mapped Pwm channel.
 * @param[in] SignalId Configured logical PWM signal identifier.
 * @param[in] DutyCycle Scaled duty cycle (0x0000 = 0%, 0x8000 = 100%).
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, or missing Pwm hook.
 * Preconditions: IoHwAb and Pwm are initialized and SignalId exists in pwm_signals.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType IoHwAb_SetPwmDuty(IoHwAb_SignalIdType SignalId, IoHwAb_DutyCycleType DutyCycle);

/** Update both period and duty cycle of a logical PWM signal on its mapped Pwm channel.
 * @param[in] SignalId Configured logical PWM signal identifier.
 * @param[in] Period Target period in ticks.
 * @param[in] DutyCycle Scaled duty cycle (0x0000 = 0%, 0x8000 = 100%).
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, or missing Pwm hook.
 * Preconditions: IoHwAb and Pwm are initialized and SignalId exists in pwm_signals.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_SetPwmPeriodAndDuty(IoHwAb_SignalIdType SignalId, IoHwAb_PeriodType Period, IoHwAb_DutyCycleType DutyCycle);

/** Force a logical PWM signal output to its configured idle state.
 * @param[in] SignalId Configured logical PWM signal identifier.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid signal, or missing Pwm hook.
 * Preconditions: IoHwAb and Pwm are initialized and SignalId exists in pwm_signals.
 * Context: SWC via RTE or BSW task outside IoHwAb exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
IOHWAB_SEC_CODE Std_ReturnType IoHwAb_SetPwmOutputToIdle(IoHwAb_SignalIdType SignalId);

#define IOHWAB_STOP_SEC_CODE
#include "IoHwAb_MemMap.h"

#endif
