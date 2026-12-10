/** @file Link-time platform hooks for the DET halt and recursion policy. */
#ifndef DET_PLATFORM_H
#define DET_PLATFORM_H

/* === Includes =========================================================== */
#include "Det_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Det_Platform.h -> Det_Version.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Det_Platform.h -> Det_Version.h: incompatible AUTOSAR release"
#endif

#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Det_Platform.h -> Det_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Det_Platform.h -> Det_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define DET_START_SEC_CODE
#include "Det_MemMap.h"

/** Enter this thread's nonreturning development report.
 * @return TRUE on first entry; FALSE on recursive entry.
 * Preconditions: Outside every exclusive area.
 * Context: Reporting thread or target execution context.
 * Reentrancy: Independent across threads; recursive entry returns FALSE.
 * Ownership: The thread-local marker lasts until the execution context stops.
 */
DET_CODE boolean Det_PlatformEnterDevelopmentReport(void);

/** Stop execution after development reporting.
 * @par Return
 * None.
 * This function never returns.
 * Preconditions: All reporting callouts and exclusive areas have finished.
 * Context: Reporting thread or target execution context.
 * Reentrancy: Concurrent calls stop the same ECU.
 * Ownership: No parameters or retained storage.
 */
DET_CODE void Det_PlatformHalt(void);

#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"

#endif
