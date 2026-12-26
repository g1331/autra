/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E.h
 *  @module    E2E  (BSW / Library)
 *  @brief     AUTOSAR CP R24-11 E2E communication protection interfaces.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef E2E_H
#define E2E_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "E2E.h -> E2E_Version.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E.h -> E2E_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "E2E.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "E2E.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "E2E.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E.h -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E.h -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

#define E2E_E_OK             E_OK  /**< Successful check. */
#define E2E_E_INPUTERR_NULL  0x13u /**< Required pointer missing. */
#define E2E_E_INPUTERR_WRONG 0x17u /**< Invalid input or layout. */
#define E2E_E_INTERR         0x19u /**< Internal failure. */
#define E2E_E_WRONGSTATE     0x1au /**< Monitor still deinitialized. */

/** PCheck Status. */
typedef enum
{
    E2E_P_OK            = 0, /**< Successful check. */
    E2E_P_REPEATED      = 1, /**< Same counter as the previous frame. */
    E2E_P_WRONGSEQUENCE = 2, /**< Counter outside the tolerated gap. */
    E2E_P_ERROR         = 3, /**< Integrity or API failure. */
    E2E_P_NOTAVAILABLE  = 4, /**< Unfilled history slot. */
    E2E_P_NONEWDATA     = 5  /**< No frame supplied. */
} E2E_PCheckStatusType;
/** SMState. */
typedef enum
{
    E2E_SM_VALID   = 0, /**< Communication accepted. */
    E2E_SM_DEINIT  = 1, /**< Monitor not initialized. */
    E2E_SM_NODATA  = 2, /**< Awaiting the first usable frame. */
    E2E_SM_INIT    = 3, /**< Collecting initial evidence. */
    E2E_SM_INVALID = 4  /**< Recovery thresholds apply. */
} E2E_SMStateType;
/** SMConfig. */
typedef struct
{
    uint8   WindowSizeValid;          /**< History capacity in cycles. */
    uint8   MinOkStateInit;           /**< Required OK samples in INIT. */
    uint8   MaxErrorStateInit;        /**< Allowed errors in INIT. */
    uint8   MinOkStateValid;          /**< Required OK samples in VALID. */
    uint8   MaxErrorStateValid;       /**< Allowed errors in VALID. */
    uint8   MinOkStateInvalid;        /**< Required OK samples in INVALID. */
    uint8   MaxErrorStateInvalid;     /**< Allowed errors in INVALID. */
    uint8   WindowSizeInit;           /**< Initial observation span. */
    uint8   WindowSizeInvalid;        /**< Recovery observation span. */
    boolean ClearToInvalid;           /**< Discard history on degradation. */
    boolean transitToInvalidExtended; /**< Bound time spent awaiting valid data. */
} E2E_SMConfigType;
/** SMCheck State. */
typedef struct
{
    uint8          *ProfileStatusWindow; /**< Caller owns WindowSizeValid bytes for this channel. */
    uint8           WindowTopIndex;      /**< Next slot in the ring. */
    uint8           OkCount;             /**< OK samples in the current window. */
    uint8           ErrorCount;          /**< Error samples in the current window. */
    E2E_SMStateType SMState;             /**< Active supervision phase. */
    uint8           NoDataInitCount;     /**< Elapsed cycles in extended startup. */
} E2E_SMCheckStateType;

/** P01Data IDMode. */
typedef enum
{
    E2E_P01_DATAID_BOTH   = 0, /**< Low then high ID byte. */
    E2E_P01_DATAID_ALT    = 1, /**< Even counter selects the low byte. */
    E2E_P01_DATAID_LOW    = 2, /**< Only the low byte. */
    E2E_P01_DATAID_NIBBLE = 3  /**< Transmit four ID bits explicitly. */
} E2E_P01DataIDMode;
/** P01Config. */
typedef struct
{
    uint16            CounterOffset;          /**< Bit position of counter nibble. */
    uint16            CRCOffset;              /**< Bit position of CRC byte. */
    uint16            DataID;                 /**< Implicit identification value. */
    uint16            DataIDNibbleOffset;     /**< Bit position of explicit ID nibble. */
    E2E_P01DataIDMode DataIDMode;             /**< ID inclusion rule. */
    uint16            DataLength;             /**< Protected length in bits including header. */
    uint8             MaxDeltaCounterInit;    /**< Tolerance before the next check increments it. */
    uint8             MaxNoNewOrRepeatedData; /**< Quiet cycles tolerated before synchronization. */
    uint8             SyncCounterInit;        /**< Required resynchronization cycles. */
} E2E_P01ConfigType;
/** P02Config. */
typedef struct
{
    uint16 DataLength;             /**< Protected length in bits including header. */
    uint8  DataIDList[16];         /**< One implicit ID per counter value. */
    uint8  MaxDeltaCounterInit;    /**< Tolerance before the next check increments it. */
    uint8  MaxNoNewOrRepeatedData; /**< Quiet cycles tolerated before synchronization. */
    uint8  SyncCounterInit;        /**< Required resynchronization cycles. */
    uint16 Offset;                 /**< Header bit position. */
} E2E_P02ConfigType;
/** P05Config. */
typedef struct
{
    uint16 Offset;          /**< Header bit position. */
    uint16 DataLength;      /**< Protected length in bits including header. */
    uint16 DataID;          /**< Implicit identification value. */
    uint8  MaxDeltaCounter; /**< Largest accepted forward step. */
} E2E_P05ConfigType;

/* P01 and P02 share the same receiver layout and status encoding. */
/** P01Check Status. */
typedef enum
{
    E2E_P01STATUS_OK            = 0x00, /**< Successful check. */
    E2E_P01STATUS_NONEWDATA     = 0x01, /**< No frame supplied. */
    E2E_P01STATUS_WRONGCRC      = 0x02, /**< Integrity check failed. */
    E2E_P01STATUS_SYNC          = 0x03, /**< Receiver synchronizing. */
    E2E_P01STATUS_INITIAL       = 0x04, /**< First valid counter. */
    E2E_P01STATUS_REPEATED      = 0x08, /**< Same counter as the previous frame. */
    E2E_P01STATUS_OKSOMELOST    = 0x20, /**< Forward gap within tolerance. */
    E2E_P01STATUS_WRONGSEQUENCE = 0x40, /**< Counter outside the tolerated gap. */
    E2E_P02STATUS_OK            = 0x00, /**< Successful check. */
    E2E_P02STATUS_NONEWDATA     = 0x01, /**< No frame supplied. */
    E2E_P02STATUS_WRONGCRC      = 0x02, /**< Integrity check failed. */
    E2E_P02STATUS_SYNC          = 0x03, /**< Receiver synchronizing. */
    E2E_P02STATUS_INITIAL       = 0x04, /**< First valid counter. */
    E2E_P02STATUS_REPEATED      = 0x08, /**< Same counter as the previous frame. */
    E2E_P02STATUS_OKSOMELOST    = 0x20, /**< Forward gap within tolerance. */
    E2E_P02STATUS_WRONGSEQUENCE = 0x40, /**< Counter outside the tolerated gap. */
} E2E_P01CheckStatusType;
/** P05Check Status. */
typedef enum
{
    E2E_P05STATUS_OK            = 0x00, /**< Successful check. */
    E2E_P05STATUS_NONEWDATA     = 0x01, /**< No frame supplied. */
    E2E_P05STATUS_ERROR         = 0x07, /**< Integrity or API failure. */
    E2E_P05STATUS_REPEATED      = 0x08, /**< Same counter as the previous frame. */
    E2E_P05STATUS_OKSOMELOST    = 0x20, /**< Forward gap within tolerance. */
    E2E_P05STATUS_WRONGSEQUENCE = 0x40, /**< Counter outside the tolerated gap. */
} E2E_P05CheckStatusType;
/** Same representation and semantics as P01. */
typedef E2E_P01CheckStatusType E2E_P02CheckStatusType;
/** P01Check State. */
typedef struct
{
    uint8                  LastValidCounter;           /**< Reference for the next sequence check. */
    uint8                  MaxDeltaCounter;            /**< Largest accepted forward step. */
    boolean                WaitForFirstData;           /**< Accept the first intact counter as reference. */
    boolean                NewDataAvailable;           /**< Caller indicates a fresh reception. */
    uint8                  LostData;                   /**< Frames skipped by the last accepted step. */
    E2E_P01CheckStatusType Status;                     /**< Most recent profile result. */
    uint8                  SyncCounter;                /**< Remaining synchronization cycles. */
    uint8                  NoNewOrRepeatedDataCounter; /**< Saturating count of stale cycles. */
} E2E_P01CheckStateType;
/** Same representation and semantics as P01. */
typedef E2E_P01CheckStateType E2E_P02CheckStateType;
/** P05Check State. */
typedef struct
{
    E2E_P05CheckStatusType Status;  /**< Most recent profile result. */
    uint8                  Counter; /**< Current profile counter. */
} E2E_P05CheckStateType;
/** P01Protect State. */
typedef struct
{
    uint8 Counter; /**< Current profile counter. */
} E2E_P01ProtectStateType;
/** P02Protect State. */
typedef struct
{
    uint8 Counter; /**< Current profile counter. */
} E2E_P02ProtectStateType;
/** P05Protect State. */
typedef struct
{
    uint8 Counter; /**< Current profile counter. */
} E2E_P05ProtectStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
/** Read implementation identity.
 * @param[out] Versioninfo Destination, ignored when null.
 * @par Return None.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE void E2E_GetVersionInfo(Std_VersionInfoType *Versioninfo);
/** Initialize supervision history.
 * @param[in,out] state Caller-owned channel state.
 * @param[in] config Channel parameters.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Provide WindowSizeValid bytes in ProfileStatusWindow.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_SMCheckInit(E2E_SMCheckStateType *state, const E2E_SMConfigType *config);
/** Advance one supervision cycle.
 * @param[in] status Profile result.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Provide WindowSizeValid bytes in ProfileStatusWindow.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_SMCheck(E2E_PCheckStatusType status, const E2E_SMConfigType *config, E2E_SMCheckStateType *state);
/** Initialize transmit counter.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P01ProtectInit(E2E_P01ProtectStateType *state);
/** Write protection fields and advance the counter.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in,out] data Protected frame.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P01Protect(const E2E_P01ConfigType *config, E2E_P01ProtectStateType *state, uint8 *data);
/** Reset receiver history.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P01CheckInit(E2E_P01CheckStateType *state);
/** Validate integrity and record the sequence result.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in] data Protected frame.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P01Check(const E2E_P01ConfigType *config, E2E_P01CheckStateType *state, const uint8 *data);
/** Map profile status to a monitor input.
 * @param[in] result Check return code.
 * @param[in] status Profile result.
 * @param[in] profileBehavior TRUE selects legacy synchronization mapping.
 * @return Profile-independent status.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE E2E_PCheckStatusType
E2E_P01MapStatusToSM(Std_ReturnType result, E2E_P01CheckStatusType status, boolean profileBehavior);
/** Initialize transmit counter.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P02ProtectInit(E2E_P02ProtectStateType *state);
/** Write protection fields and advance the counter.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in,out] data Protected frame.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P02Protect(const E2E_P02ConfigType *config, E2E_P02ProtectStateType *state, uint8 *data);
/** Reset receiver history.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P02CheckInit(E2E_P02CheckStateType *state);
/** Validate integrity and record the sequence result.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in] data Protected frame.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P02Check(const E2E_P02ConfigType *config, E2E_P02CheckStateType *state, const uint8 *data);
/** Map profile status to a monitor input.
 * @param[in] result Check return code.
 * @param[in] status Profile result.
 * @param[in] profileBehavior TRUE selects legacy synchronization mapping.
 * @return Profile-independent status.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE E2E_PCheckStatusType
E2E_P02MapStatusToSM(Std_ReturnType result, E2E_P02CheckStatusType status, boolean profileBehavior);
/** Initialize transmit counter.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P05ProtectInit(E2E_P05ProtectStateType *state);
/** Write protection fields and advance the counter.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in,out] data Protected frame.
 * @param[in] length Frame bytes including the header.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P05Protect(const E2E_P05ConfigType *config, E2E_P05ProtectStateType *state, uint8 *data, uint16 length);
/** Reset receiver history.
 * @param[in,out] state Caller-owned channel state.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE Std_ReturnType E2E_P05CheckInit(E2E_P05CheckStateType *state);
/** Validate integrity and record the sequence result.
 * @param[in] config Channel parameters.
 * @param[in,out] state Caller-owned channel state.
 * @param[in] data Protected frame.
 * @param[in] length Frame bytes including the header.
 * @return E2E_E_OK on execution, otherwise an E2E error code.
 * Preconditions: Initialize state and supply DataLength bits. Null data with zero length denotes no
 * reception. Context: Synchronous. Reentrancy: Independent channels. Ownership: Caller retains all
 * arguments.
 */
E2E_SEC_CODE Std_ReturnType
E2E_P05Check(const E2E_P05ConfigType *config, E2E_P05CheckStateType *state, const uint8 *data, uint16 length);
/** Map profile status to a monitor input.
 * @param[in] result Check return code.
 * @param[in] status Profile result.
 * @return Profile-independent status.
 * Preconditions: None.
 * Context: Synchronous.
 * Reentrancy: Independent channels.
 * Ownership: Caller retains all arguments.
 */
E2E_SEC_CODE E2E_PCheckStatusType E2E_P05MapStatusToSM(Std_ReturnType result, E2E_P05CheckStatusType status);
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
#endif
