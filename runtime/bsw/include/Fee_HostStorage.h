/** @file Project-private host-emulated-nv-store provider boundary. */
#ifndef FEE_HOSTSTORAGE_H
#define FEE_HOSTSTORAGE_H
#include "MemIf_Types.h"
#include "Std_Types.h"

/** Read bytes from a valid slot.
 * @param[in] slot Image offset of the validity byte.
 * @param[in] offset Offset within the payload.
 * @param[out] data Destination of length bytes.
 * @param[in] length Byte count validated by Fee.
 * @return MEMIF_JOB_OK or MEMIF_BLOCK_INVALID.
 * Preconditions: Image loaded, in-range slot and data, no FEE_STATE held.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows writable storage for the call.
 */
MemIf_JobResultType Fee_HostStorageRead(uint32 slot, uint16 offset, uint8 *data, uint16 length);
/** Stage a complete slot or invalidate it.
 * @param[in] slot Image offset of the validity byte.
 * @param[in] data Source buffer or NULL to invalidate.
 * @param[in] length Configured payload length.
 * @return MEMIF_JOB_OK when staged.
 * Preconditions: Image loaded, valid slot and data, no FEE_STATE held.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows source until return.
 */
MemIf_JobResultType Fee_HostStorageStage(uint32 slot, const uint8 *data, uint16 length);
#endif
