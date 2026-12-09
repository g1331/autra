/** @file Flash EEPROM emulation APIs for the configured logical slots. */
#ifndef FEE_H
#define FEE_H
#include "Fee_Version.h"
#include "MemIf_Types.h"
#include "Std_Types.h"

/** Logical block interval in the provider image. */
typedef struct {
    uint16 number; /**< Logical Fee block number. */
    uint32 offset; /**< Position of the slot validity byte in the provider image. */
    uint16 length; /**< Payload length excluding the validity byte. */
} Fee_BlockType;

/** Immutable slot configuration selected at startup. */
typedef struct {
    const Fee_BlockType *blocks; /**< Immutable table of configured slots. */
    uint16 count;                /**< Number of configured slots. */
} Fee_ConfigType;

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

/** Select the logical slot configuration.
 * @param[in] ConfigPtr Non-null immutable configuration. Use count = 0 to select no slots.
 * @par Return
 * None.
 * Preconditions: The provider is prepared and no job is in flight.
 * Context: Serialized startup.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains the configuration pointer.
 */
FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr);
/** Queue a slice read.
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] BlockOffset Offset inside the block.
 * @param[out] DataBufferPtr Destination for the requested bytes.
 * @param[in] Length Positive byte count within the remaining block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: The destination remains writable until completion.
 */
FEE_CODE Std_ReturnType Fee_Read(uint16 BlockNumber,
                                 uint16 BlockOffset,
                                 uint8 *DataBufferPtr,
                                 uint16 Length);
/** Queue a full slot write.
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] DataBufferPtr Source containing the full configured block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: The caller keeps the source stable until completion.
 */
FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr);
/** Queue logical invalidation.
 * @param[in] BlockNumber Configured logical block number.
 * @return E_OK when queued, E_NOT_OK for an invalid block or occupied queue.
 * Preconditions: Initialized Fee.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber);
/** Observe initialization and execution state.
 * @return MEMIF_UNINIT, MEMIF_IDLE or MEMIF_BUSY in this profile.
 * Preconditions: May be called before initialization.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE MemIf_StatusType Fee_GetStatus(void);
/** Observe completion of the last accepted job.
 * @return The most recent job result. Before initialization, reports FEE_E_UNINIT.
 * Preconditions: Fee initialized.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE MemIf_JobResultType Fee_GetJobResult(void);
/** Advance one job through the host provider.
 * @par Return
 * None.
 * Preconditions: Outside all exclusive areas. Calls the provider after leaving FEE_STATE.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE void Fee_MainFunction(void);

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Fee_Version.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Fee_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Fee_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Fee_MemMap.h: incompatible AUTOSAR release"
#endif
#endif
