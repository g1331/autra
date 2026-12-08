/** @file Flash EEPROM emulation APIs for the configured logical slots. */
#ifndef FEE_H
#define FEE_H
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

#define RTE_FEE_START_SEC_CODE
#include "Rte_MemMap.h"

/** Select the logical slot configuration.
 * @param[in] ConfigPtr Immutable slot table, or NULL to select no slots.
 * @par Return
 * None.
 * Preconditions: The provider is prepared and no job is in flight.
 * Context: Serialized startup.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains the configuration pointer.
 */
RTE_FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr);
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
RTE_FEE_CODE Std_ReturnType Fee_Read(uint16 BlockNumber,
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
RTE_FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr);
/** Queue logical invalidation.
 * @param[in] BlockNumber Configured logical block number.
 * @return E_OK when queued, E_NOT_OK for an invalid block or occupied queue.
 * Preconditions: Initialized Fee.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber);
/** Observe initialization and execution state.
 * @return MEMIF_UNINIT, MEMIF_IDLE or MEMIF_BUSY in this profile.
 * Preconditions: May be called before initialization.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_FEE_CODE MemIf_StatusType Fee_GetStatus(void);
/** Observe completion of the last accepted job.
 * @return The most recent job result, or MEMIF_JOB_FAILED while uninitialized.
 * Preconditions: May be called before initialization.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_FEE_CODE MemIf_JobResultType Fee_GetJobResult(void);
/** Advance one job through the host provider.
 * @par Return
 * None.
 * Preconditions: Outside all exclusive areas. Calls the provider after leaving FEE_STATE.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_FEE_CODE void Fee_MainFunction(void);

#define RTE_FEE_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
