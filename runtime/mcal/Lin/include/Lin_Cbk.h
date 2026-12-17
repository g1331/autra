/** @file Pure-C LIN virtual bus observation and slave response callback hooks. */
#ifndef LIN_CBK_H
#define LIN_CBK_H

/* === Includes =========================================================== */
#include "Lin.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LIN_AR_RELEASE_MAJOR_VERSION) || !defined(LIN_AR_RELEASE_MINOR_VERSION)
#error "Lin_Cbk.h -> Lin.h: missing AUTOSAR release"
#elif (LIN_AR_RELEASE_MAJOR_VERSION != 4U) || (LIN_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Cbk.h -> Lin.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Lin_Cbk.h -> Lin_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Cbk.h -> Lin_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
/** Bus frame observer callback invoked outside LIN_STATE on frame/sleep transmission. */
typedef void (*Lin_BusTxObserverType)(
    uint8 Channel,
    Lin_FramePidType Pid,
    Lin_FrameCsModelType Cs,
    Lin_FrameResponseType Drc,
    Lin_FrameDlType Dl,
    const uint8 *Sdu,
    uint8 Checksum);

/* === Public Functions & Callbacks ======================================= */
#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

/** Register or clear an observer for master frames transmitted on the virtual LIN bus.
 * @param[in] Observer Callback invoked outside LIN_STATE, or NULL_PTR to unregister.
 * @par Return
 * None.
 * Preconditions: Callable before or after Lin_Init.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Observer function pointer is retained until cleared or overwritten.
 */
LIN_CODE void Lin_RegisterBusObserver(Lin_BusTxObserverType Observer);

/** Stage a simulated slave response for subsequent master RX headers on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @param[in] Data Borrowed response payload bytes (length 1..8).
 * @param[in] Length Response payload length in bytes (1..8).
 * @param[in] CorruptChecksum When TRUE, intentionally corrupt the simulated checksum byte.
 * @return E_OK when staged, or E_NOT_OK on uninit, invalid channel, NULL Data, or invalid length.
 * Preconditions: Driver is initialized.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: Payload bytes are copied into driver storage; no caller pointer is retained.
 */
LIN_CODE Std_ReturnType Lin_ProvideSlaveResponse(
    uint8 Channel,
    uint8 FrameId,
    const uint8 *Data,
    Lin_FrameDlType Length,
    boolean CorruptChecksum);

/** Clear a previously staged simulated slave response for a frame ID on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @return E_OK when cleared, or E_NOT_OK on uninit or invalid channel.
 * Preconditions: Driver is initialized.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_CODE Std_ReturnType Lin_ClearSlaveResponse(uint8 Channel, uint8 FrameId);

/** Latch a simulated slave bus wakeup pulse on a sleeping virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when latched in LIN_CH_SLEEP with wakeup support enabled, or E_NOT_OK otherwise.
 * Preconditions: Driver is initialized and channel is in LIN_CH_SLEEP.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_CODE Std_ReturnType Lin_IndicateBusWakeup(uint8 Channel);

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"

#endif
