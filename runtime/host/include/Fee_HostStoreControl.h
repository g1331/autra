/** @file Project-private process lifecycle for host-emulated-nv-store. */
#ifndef FEE_HOSTSTORECONTROL_H
#define FEE_HOSTSTORECONTROL_H
#include "Std_Types.h"

/** Select an existing directory for host persistence.
 * @param[in] directory Directory path or NULL for volatile storage.
 * @par Return
 * None.
 * Preconditions: Before StartOS.
 * Context: Native main thread.
 * Reentrancy: Non-reentrant.
 * Ownership: Path storage remains alive until process exit.
 */
void Fee_HostStoreDirectory(const char *directory);
/** Initialize the process image and load a compatible persisted image.
 * @param[out] image Generated buffer of size bytes.
 * @param[in] size Configured image payload length.
 * @param[in] layout Configuration layout hash.
 * @par Return
 * None.
 * Preconditions: Provider is not serving any jobs.
 * Context: Startup task.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains the generated image for the process lifetime.
 */
void Fee_HostStoreLoad(uint8 *image, uint32 size, uint32 layout);
/** Publish the complete process image on graceful shutdown.
 * @return E_OK for a successful commit or volatile store, E_NOT_OK on failure.
 * Preconditions: All memory jobs completed and owner dispatch stopped.
 * Context: ShutdownHook, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Reads the retained image until return.
 */
Std_ReturnType Fee_HostStoreCommit(void);
#endif
