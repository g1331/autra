/** @file Standard PduR interface callbacks, for configured NM user data. */
#ifndef PDUR_CANNM_H
#define PDUR_CANNM_H

/* === Includes =========================================================== */
#include "PduR_Version.h"
#include "PduR.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "PduR_CanNm.h -> PduR_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "PduR_CanNm.h -> PduR_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define PDUR_START_SEC_CODE
#include "PduR_MemMap.h"

/** Forward a lower result using the configured upper handle (SWS_PduR_00365).
 * A direct gateway has no upper confirmation (SWS_PduR_00640).
 * @param[in] TxPduId A configured lower Tx handle.
 * @param[in] result E_OK for a successful frame, E_NOT_OK for failure.
 * @par Return
 * None.
 * Preconditions: Initialized and a matching route; otherwise no action.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: None.
 */
PDUR_CODE void PduR_CanNmTxConfirmation(PduIdType TxPduId, Std_ReturnType result);

/** Ask the upper callback to fill the lower buffer (SWS_PduR_00369).
 * @param[in] TxPduId A configured lower Tx handle.
 * @param[in,out] PduInfoPtr Non-NULL borrowed descriptor; input SduLength is capacity, output
 * length and bytes are supplied by the upper callback.
 * @return The upper result; E_NOT_OK for NULL info, no route, no trigger callback or an
 * uninitialized router. Preconditions: Initialized and a route with a trigger callback; otherwise
 * E_NOT_OK with the descriptor unchanged. Context: lower-layer callback, including interrupt
 * context; not inside an exclusive area. Reentrancy: reentrant for different PDU IDs; not reentrant
 * for the same PDU ID. Ownership: No pointer is retained; the destination callback defines writes
 * on success or refusal.
 */
PDUR_CODE Std_ReturnType PduR_CanNmTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr);

#define PDUR_STOP_SEC_CODE
#include "PduR_MemMap.h"

#endif
