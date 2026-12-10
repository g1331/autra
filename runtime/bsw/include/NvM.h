/** @file NvM asynchronous block access and polling for the host persistence profile. */
#ifndef NVM_H
#define NVM_H

/* === Includes =========================================================== */
#include "NvM_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NVM_AR_RELEASE_MAJOR_VERSION) || !defined(NVM_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> NvM_Version.h: missing AUTOSAR release"
#elif (NVM_AR_RELEASE_MAJOR_VERSION != 4U) || (NVM_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> NvM_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> NvM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> NvM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Macros ====================================================== */
#define NVM_REQ_OK      ((NvM_RequestResultType)0u) /**< Completed successfully. */
#define NVM_REQ_NOT_OK  ((NvM_RequestResultType)1u) /**< Completed with a request failure. */
#define NVM_REQ_PENDING ((NvM_RequestResultType)2u) /**< Waiting for asynchronous completion. */
#define NVM_REQ_RESTORED_DEFAULTS \
    ((NvM_RequestResultType)8u) /**< Recovered the RAM image from configured ROM data. */

/* === Public Types ======================================================= */
/** Logical application block identifier. */
typedef uint16 NvM_BlockIdType;

/** Asynchronous request result from the NvM ledger. */
typedef uint8 NvM_RequestResultType;

/** Configuration selector type; this pre-compile profile selects NULL. */
typedef struct NvM_Config NvM_ConfigType;

/* === Public Functions & Callbacks ======================================= */
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"

/** Initialize the request ledger.
 * @param[in] ConfigPtr NULL selector for the pre-compile configuration.
 * @par Return
 * None.
 * Preconditions: Fee initialized and no NvM request in flight.
 * Context: Serialized startup.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
NVM_CODE void NvM_Init(const NvM_ConfigType *ConfigPtr);

/** Queue restoration of configured permanent RAM blocks.
 * @par Return
 * None.
 * Preconditions: Initialized NvM and no pending multi-block request.
 * Context: ECU or integration task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
NVM_CODE void NvM_ReadAll(void);

/** Queue writes of configured permanent RAM blocks.
 * @par Return
 * None.
 * Preconditions: Initialized NvM and no pending multi-block request.
 * Context: ECU task or serialized graceful shutdown.
 * Reentrancy: Non-reentrant.
 * Ownership: The RAM blocks stay stable until the write completes.
 */
NVM_CODE void NvM_WriteAll(void);

/** Read a block asynchronously. ROM restoration has its own completion result.
 * @param[in] BlockId Configured NvM identifier.
 * @param[out] DstPtr Destination of block length, or NULL for permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM and valid destination.
 * Context: ECU or integration task.
 * Reentrancy: Concurrent submissions serialize through the NvM area.
 * Ownership: A supplied destination stays writable until completion.
 */
NVM_CODE Std_ReturnType NvM_ReadBlock(NvM_BlockIdType BlockId, void *DstPtr);

/** Stage a block asynchronously. The host publishes on graceful shutdown.
 * @param[in] BlockId Configured NvM identifier.
 * @param[in] SrcPtr Source of block length, or NULL for permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM and valid source.
 * Context: ECU or integration task.
 * Reentrancy: Concurrent submissions serialize through the NvM area.
 * Ownership: A supplied source stays readable and stable until completion.
 */
NVM_CODE Std_ReturnType NvM_WriteBlock(NvM_BlockIdType BlockId, const void *SrcPtr);

/** Observe the current block request result.
 * @param[in] BlockId Configured ID, or 0 for the multi-block result.
 * @param[out] RequestResultPtr Destination for the result.
 * @return E_OK on success, E_NOT_OK leaves the destination untouched.
 * Preconditions: Initialized NvM and valid output.
 * Context: ECU or integration task.
 * Reentrancy: Concurrent observers serialize through the NvM area.
 * Ownership: No caller storage is retained.
 */
NVM_CODE Std_ReturnType
NvM_GetErrorStatus(NvM_BlockIdType BlockId, NvM_RequestResultType *RequestResultPtr);

/** Advance the selected request by one lower-layer operation.
 * @par Return
 * None.
 * Preconditions: May run while idle. Outside all exclusive areas.
 * Context: Owner task or serialized lifecycle polling.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
NVM_CODE void NvM_MainFunction(void);

#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

#endif
