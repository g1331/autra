/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Gpt.h
 *  @module    Gpt  (MCAL)
 *  @brief     General Purpose Timer (GPT) MCAL channel driver interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef GPT_H
#define GPT_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Gpt_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(GPT_AR_RELEASE_MAJOR_VERSION) || !defined(GPT_AR_RELEASE_MINOR_VERSION)
#error "Gpt.h -> Gpt_Version.h: missing AUTOSAR release"
#elif (GPT_AR_RELEASE_MAJOR_VERSION != 4U) || (GPT_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.h -> Gpt_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Gpt.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Gpt.h -> Gpt_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.h -> Gpt_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define GPT_MAX_CHANNELS 16u /**< Maximum configured GPT channels supported by this driver. */

/* Development errors (SWS_Gpt_91000). */
#define GPT_E_UNINIT              0x0Au /**< API service called without initialization. */
#define GPT_E_ALREADY_INITIALIZED 0x0Du /**< Init called when already initialized. */
#define GPT_E_INIT_FAILED         0x0Eu /**< Initialization configuration failed validation. */
#define GPT_E_PARAM_CHANNEL       0x14u /**< Invalid channel ID or missing notification. */
#define GPT_E_PARAM_VALUE         0x15u /**< Target tick value out of range. */
#define GPT_E_PARAM_POINTER       0x16u /**< Null pointer argument passed to API. */
#define GPT_E_PARAM_MODE          0x1Fu /**< Invalid driver operating mode. */

/* Runtime errors (SWS_Gpt_91001). */
#define GPT_E_BUSY 0x0Bu /**< API service called while a timer channel is running. */
#define GPT_E_MODE 0x0Cu /**< API service called in an incompatible driver mode. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Numeric identifier of a GPT channel (SWS_Gpt_00358). */
typedef uint32 Gpt_ChannelType;

/** Timer tick count for starting and querying channels (SWS_Gpt_00359). */
typedef uint32 Gpt_ValueType;

/** Operating mode of the GPT driver (SWS_Gpt_00360). */
typedef enum
{
    GPT_MODE_NORMAL = 0x00u, /**< Normal operation mode with active timer channels. */
    GPT_MODE_SLEEP  = 0x01u  /**< Reduced power mode; non-wakeup channels are stopped. */
} Gpt_ModeType;

/** Channel expiry behavior after reaching the target tick count (ECUC_Gpt_00309). */
typedef enum
{
    GPT_CH_MODE_CONTINUOUS = 0x00u, /**< Reload and continue counting after expiry. */
    GPT_CH_MODE_ONESHOT    = 0x01u  /**< Stop in expired state after target is reached. */
} Gpt_ChannelModeType;

/** Channel expiry notification callback signature (SWS_Gpt_00292). */
typedef void (*Gpt_NotificationType)(void);

/** Immutable configuration for one GPT timer channel. */
typedef struct
{
    Gpt_ChannelType      channel_id;        /**< Unique numeric GPT channel identifier. */
    Gpt_ChannelModeType  mode;              /**< Continuous or one-shot channel behavior. */
    uint32               tick_frequency_hz; /**< Nonzero channel tick clock frequency in Hz. */
    Gpt_ValueType        tick_value_max;    /**< Nonzero maximum target value in ticks. */
    Gpt_NotificationType notification;      /**< Optional expiry callback, or NULL_PTR. */
} Gpt_ChannelConfigType;

/** Driver configuration set passed to Gpt_Init (SWS_Gpt_00357). */
typedef struct
{
    const Gpt_ChannelConfigType *channels;      /**< Array of channel_count channel descriptors. */
    uint32                       channel_count; /**< Number of configured channels, 1..GPT_MAX_CHANNELS. */
} Gpt_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define GPT_START_SEC_CODE
#include "Gpt_MemMap.h"

/** Return the version information of the GPT module (SWS_Gpt_00279).
 * @param[out] VersionInfoPtr Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside GPT exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns VersionInfoPtr; no pointer is retained.
 */
GPT_SEC_CODE void Gpt_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr);

/** Initialize the GPT driver and all configured timer channels (SWS_Gpt_00280).
 * @param[in] ConfigPtr Immutable configuration set borrowed until Gpt_DeInit.
 * @par Return
 * None.
 * Preconditions: Driver is uninitialized.
 * Context: Startup, outside GPT exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows ConfigPtr and its channel array until Gpt_DeInit.
 */
GPT_SEC_CODE void Gpt_Init(const Gpt_ConfigType *ConfigPtr);

/** Deinitialize the GPT driver when no channel is running (SWS_Gpt_00281).
 * @par Return
 * None.
 * Preconditions: Driver is initialized and no timer channel is running.
 * Context: Shutdown, outside GPT exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases the borrowed configuration pointer on success.
 */
GPT_SEC_CODE void Gpt_DeInit(void);

/** Return the ticks elapsed since the last start or continuous reload (SWS_Gpt_00282).
 * @param[in] Channel Configured numeric GPT channel identifier.
 * @return Elapsed ticks, or 0u when uninitialized, invalid, or never started.
 * Preconditions: Driver is initialized.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE Gpt_ValueType Gpt_GetTimeElapsed(Gpt_ChannelType Channel);

/** Return the ticks remaining until the target time is reached (SWS_Gpt_00283).
 * @param[in] Channel Configured numeric GPT channel identifier.
 * @return Remaining ticks, or 0u when uninitialized, invalid, unstarted, or expired.
 * Preconditions: Driver is initialized.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE Gpt_ValueType Gpt_GetTimeRemaining(Gpt_ChannelType Channel);

/** Start a configured timer channel with the requested target ticks (SWS_Gpt_00284).
 * @param[in] Channel Configured numeric GPT channel identifier.
 * @param[in] Value Positive target tick count up to the channel tick_value_max.
 * @par Return
 * None.
 * Preconditions: Driver is initialized and Channel is not running.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_StartTimer(Gpt_ChannelType Channel, Gpt_ValueType Value);

/** Stop a running timer channel without clearing its elapsed snapshot (SWS_Gpt_00285).
 * @param[in] Channel Configured numeric GPT channel identifier.
 * @par Return
 * None.
 * Preconditions: Driver is initialized.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_StopTimer(Gpt_ChannelType Channel);

/** Enable expiry notification callbacks for a timer channel (SWS_Gpt_00286).
 * @param[in] Channel Configured numeric GPT channel with a non-NULL notification.
 * @par Return
 * None.
 * Preconditions: Driver is initialized and Channel has a configured notification.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_EnableNotification(Gpt_ChannelType Channel);

/** Disable expiry notification callbacks for a timer channel (SWS_Gpt_00287).
 * @param[in] Channel Configured numeric GPT channel with a non-NULL notification.
 * @par Return
 * None.
 * Preconditions: Driver is initialized and Channel has a configured notification.
 * Context: Task or ISR outside GPT exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_DisableNotification(Gpt_ChannelType Channel);

/** Select normal or sleep operating mode for the GPT driver (SWS_Gpt_00288).
 * @param[in] Mode GPT_MODE_NORMAL or GPT_MODE_SLEEP.
 * @par Return
 * None.
 * Preconditions: Driver is initialized.
 * Context: Mode manager outside GPT exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
GPT_SEC_CODE void Gpt_SetMode(Gpt_ModeType Mode);

#define GPT_STOP_SEC_CODE
#include "Gpt_MemMap.h"

#endif
