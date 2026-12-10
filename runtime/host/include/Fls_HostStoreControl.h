/** @file Project-private process lifecycle for host-emulated-nv-store. */
#ifndef FLS_HOSTSTORECONTROL_H
#define FLS_HOSTSTORECONTROL_H

/* === Includes =========================================================== */
#include "Std_Types.h"

/* === Public Functions & Callbacks ======================================= */
/** Select an existing directory for host persistence.
 * @param[in] directory Directory path or NULL for volatile storage.
 * @par Return
 * None.
 * Preconditions: Before StartOS.
 * Context: Native main thread.
 * Reentrancy: Non-reentrant.
 * Ownership: Path storage remains alive until process exit.
 */
void Fls_HostStoreDirectory(const char *directory);

/** Load a raw checkpoint into the virtual Fls image.
 * @param[out] image Generated buffer of size bytes.
 * @param[in] size Configured image payload length.
 * @par Return
 * None.
 * Preconditions: Fls_Init initialized the RAM image and no jobs have been accepted.
 * Context: Startup task.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains the generated image for the process lifetime.
 */
void Fls_HostStoreLoad(uint8 *image, uint32 size);

/** Publish the complete process image on a persistence trigger.
 * @return E_OK for a successful commit or volatile store, E_NOT_OK on failure.
 * Preconditions: Called by the serialized memory stack owner with no Fls jobs in flight.
 * Context: Dem main function or ShutdownHook, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Reads the retained image until return.
 */
Std_ReturnType Fls_HostStoreCommit(void);

#endif
