/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc.h
 *  @module    Adc  (MCAL)
 *  @brief     Analog-to-Digital Converter (Adc) MCAL driver interface (R24-11
 *             SWS_ADCDriver).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ADC_H
#define ADC_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Adc_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(ADC_AR_RELEASE_MAJOR_VERSION) || !defined(ADC_AR_RELEASE_MINOR_VERSION)
#error "Adc.h -> Adc_Version.h: missing AUTOSAR release"
#elif (ADC_AR_RELEASE_MAJOR_VERSION != 4U) || (ADC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.h -> Adc_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Adc.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Adc.h -> Adc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.h -> Adc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development and runtime errors (SWS_Adc_00506 / SWS_Adc_00507). */
#define ADC_E_UNINIT              0x0Au /**< API service called prior to Adc_Init. */
#define ADC_E_BUSY                0x0Bu /**< Group conversion is ongoing or buffer busy. */
#define ADC_E_IDLE                0x0Cu /**< Group is idle when stop or read was requested. */
#define ADC_E_ALREADY_INITIALIZED 0x0Du /**< Adc_Init called while already initialized. */
#define ADC_E_PARAM_CONFIG        0x0Eu /**< Invalid configuration set passed to Adc_Init. */
#define ADC_E_PARAM_POINTER       0x14u /**< NULL pointer passed to an Adc API service. */
#define ADC_E_PARAM_GROUP         0x15u /**< Invalid Adc group identifier passed. */
#define ADC_E_WRONG_CONV_MODE     0x16u /**< Requested service invalid for conversion mode. */
#define ADC_E_WRONG_TRIGG_SRC     0x17u /**< Requested service invalid for trigger source. */
#define ADC_E_NOTIF_CAPABILITY    0x18u /**< Group has no configured notification callback. */
#define ADC_E_BUFFER_UNINIT       0x19u /**< Conversion started before result buffer setup. */

/* Static driver capacity bounds. */
#define ADC_MAX_GROUPS   16u /**< Maximum configured ADC channel groups. */
#define ADC_MAX_CHANNELS 64u /**< Maximum addressable virtual ADC channel IDs (0..63). */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Numeric identifier of an ADC channel (SWS_Adc_00506). */
typedef uint16 Adc_ChannelType;

/** Numeric identifier of an ADC channel group (SWS_Adc_00507). */
typedef uint16 Adc_GroupType;

/** Conversion result sample width (SWS_Adc_00508). */
typedef uint16 Adc_ValueGroupType;

/** Number of streaming samples per channel (SWS_Adc_00518). */
typedef uint16 Adc_StreamNumSampleType;

/** Group conversion completion notification callback. */
typedef void (*Adc_NotificationFnType)(void);

/** Current conversion status of an ADC channel group (SWS_Adc_00513). */
typedef enum
{
    ADC_IDLE             = 0u, /**< Conversion not started or stopped/consumed. */
    ADC_BUSY             = 1u, /**< Conversion in progress; no new round available yet. */
    ADC_COMPLETED        = 2u, /**< At least one round done; streaming buffer not full. */
    ADC_STREAM_COMPLETED = 3u  /**< Requested sample count for all channels is available. */
} Adc_StatusType;

/** Trigger source of an ADC channel group (SWS_Adc_00514). */
typedef enum
{
    ADC_TRIGG_SRC_SW = 0u, /**< Software-triggered group conversion. */
    ADC_TRIGG_SRC_HW = 1u  /**< Hardware-triggered group conversion. */
} Adc_TriggerSourceType;

/** Conversion mode of an ADC channel group (SWS_Adc_00515). */
typedef enum
{
    ADC_CONV_MODE_ONESHOT    = 0u, /**< Single conversion pass per trigger. */
    ADC_CONV_MODE_CONTINUOUS = 1u  /**< Continuous repeated conversions until stopped. */
} Adc_GroupConvModeType;

/** Access mode of an ADC channel group (SWS_Adc_00528). */
typedef enum
{
    ADC_ACCESS_MODE_SINGLE    = 0u, /**< Single result per channel in buffer. */
    ADC_ACCESS_MODE_STREAMING = 1u  /**< Multiple sequential samples per channel. */
} Adc_GroupAccessModeType;

/** Streaming buffer overwrite policy (SWS_Adc_00519). */
typedef enum
{
    ADC_STREAM_BUFFER_LINEAR   = 0u, /**< Stop conversion once streaming buffer is full. */
    ADC_STREAM_BUFFER_CIRCULAR = 1u  /**< Wrap around and overwrite oldest samples. */
} Adc_StreamBufferModeType;

/** Immutable configuration descriptor for one ADC channel group. */
typedef struct
{
    Adc_GroupType            group_id;           /**< Configured AdcGroupId. */
    const Adc_ChannelType   *channels;           /**< Ordered array of channel_count channel IDs. */
    uint16                   channel_count;      /**< Number of channels in this group (>= 1). */
    Adc_GroupConvModeType    conv_mode;          /**< ONESHOT or CONTINUOUS conversion mode. */
    Adc_GroupAccessModeType  access_mode;        /**< SINGLE or STREAMING access mode. */
    Adc_TriggerSourceType    trigg_src;          /**< SW or HW trigger source. */
    Adc_StreamBufferModeType stream_buffer_mode; /**< LINEAR or CIRCULAR streaming buffer mode. */
    Adc_StreamNumSampleType  stream_num_samples; /**< Samples per channel (>= 1). */
    Adc_NotificationFnType   notification;       /**< Optional completion callback or NULL_PTR. */
} Adc_GroupConfigType;

/** Immutable driver configuration set passed to Adc_Init (SWS_Adc_00505). */
typedef struct
{
    const Adc_GroupConfigType *groups;                      /**< Array of group_count group descriptors. */
    uint16                     group_count;                 /**< Number of configured groups (1..ADC_MAX_GROUPS). */
    boolean                    dev_error_detect;            /**< TRUE when AdcDevErrorDetect is enabled. */
    boolean                    deinit_api;                  /**< TRUE when AdcDeInitApi is enabled. */
    boolean                    enable_start_stop_group_api; /**< TRUE when Start/Stop group APIs are enabled. */
    boolean                    read_group_api;              /**< TRUE when AdcReadGroupApi is enabled. */
    boolean                    grp_notif_capability;        /**< TRUE when group notification APIs are enabled. */
    boolean                    version_info_api;            /**< TRUE when AdcVersionInfoApi is enabled. */
} Adc_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

/** Initialize the ADC driver and reset all group states to ADC_IDLE (SWS_Adc_00365).
 * @param[in] ConfigPtr Immutable driver configuration borrowed until Adc_DeInit.
 * @par Return
 * None.
 * Preconditions: Driver is uninitialized and ConfigPtr is valid.
 * Context: Startup, outside ADC exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Driver borrows ConfigPtr until Adc_DeInit.
 */
ADC_SEC_CODE void Adc_Init(const Adc_ConfigType *ConfigPtr);

/** De-initialize the ADC driver when no group conversion is busy (SWS_Adc_00366).
 * @par Return
 * None.
 * Preconditions: Driver is initialized and no group is in ADC_BUSY state.
 * Context: Shutdown, outside ADC exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases borrowed configuration and result buffer pointers.
 */
ADC_SEC_CODE void Adc_DeInit(void);

/** Return the version information of the Adc module (SWS_Adc_00376).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after Adc_Init.
 * Context: Any context outside ADC exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
ADC_SEC_CODE void Adc_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Bind a caller-owned result buffer to an idle ADC channel group (SWS_Adc_91000).
 * @param[in] Group Configured numeric ADC group identifier.
 * @param[in] DataBufferPtr Caller-owned buffer holding channel_count * stream_num_samples values.
 * @return E_OK on acceptance, or E_NOT_OK on uninit, invalid group, NULL pointer, or busy group.
 * Preconditions: Driver is initialized and Group is in ADC_IDLE state.
 * Context: Task or init outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: Driver borrows DataBufferPtr until rebound or Adc_DeInit.
 */
ADC_SEC_CODE Std_ReturnType Adc_SetupResultBuffer(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr);

/** Start a software-triggered conversion on an ADC channel group (SWS_Adc_00367).
 * @param[in] Group Configured numeric ADC group identifier.
 * @par Return
 * None.
 * Preconditions: Driver initialized, result buffer bound, SW trigger, group not busy.
 * Context: Task outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_StartGroupConversion(Adc_GroupType Group);

/** Stop an active software-triggered ADC group conversion (SWS_Adc_00368).
 * @param[in] Group Configured numeric ADC group identifier.
 * @par Return
 * None.
 * Preconditions: Driver initialized, SW trigger, group not in ADC_IDLE.
 * Context: Task outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_StopGroupConversion(Adc_GroupType Group);

/** Read the latest conversion results for all channels of a completed ADC group (SWS_Adc_00369).
 * @param[in] Group Configured numeric ADC group identifier.
 * @param[out] DataBufferPtr Caller-owned destination array of at least channel_count entries.
 * @return E_OK when results were copied, or E_NOT_OK on uninit, invalid group/pointer, or idle.
 * Preconditions: Driver initialized and Group has completed at least one conversion round.
 * Context: Task or callback outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: Caller owns DataBufferPtr; no pointer is retained.
 */
ADC_SEC_CODE Std_ReturnType Adc_ReadGroup(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr);

/** Query the current conversion state of an ADC channel group (SWS_Adc_00374).
 * @param[in] Group Configured numeric ADC group identifier.
 * @return Current Adc_StatusType, or ADC_IDLE when uninitialized or Group is invalid.
 * Preconditions: Driver is initialized.
 * Context: Task or ISR outside ADC exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE Adc_StatusType Adc_GetGroupStatus(Adc_GroupType Group);

/** Enable completion notification callbacks for an ADC channel group (SWS_Adc_00372).
 * @param[in] Group Configured numeric ADC group identifier.
 * @par Return
 * None.
 * Preconditions: Driver initialized and Group has a non-NULL notification callback.
 * Context: Task outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_EnableGroupNotification(Adc_GroupType Group);

/** Disable completion notification callbacks for an ADC channel group (SWS_Adc_00373).
 * @param[in] Group Configured numeric ADC group identifier.
 * @par Return
 * None.
 * Preconditions: Driver initialized and Group has a non-NULL notification callback.
 * Context: Task outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_DisableGroupNotification(Adc_GroupType Group);

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"

#endif
