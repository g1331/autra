/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Windows.h
 *  @module    Os  (OS / Host Windows)
 *  @brief     Win32 header import that keeps the OS SetEvent and
 *             ApplicationType names intact.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_OS_WINDOWS_H
#define AUTOSAR_OS_WINDOWS_H
#include "Os_Version.h"
#include "Std_Types.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Os_Windows.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Windows.h -> Std_Types.h: incompatible AUTOSAR release"
#endif
/* The standard OS service and Win32 API share the spelling SetEvent. Import
 * Windows declarations without the owned public OS macro, then restore it.
 * Native users call the separately compiled adapter; apps keep the OS macro. */
#ifdef SetEvent
/* MR12 RULE 20.5 VIOLATION: the SDK import temporarily withdraws the OS service macro before
 * restoring it. */
#undef SetEvent
#define OS_RESTORE_EVENT_SERVICE STD_ON
#endif
/* Windows COM declares an unrelated ApplicationType enum. Keep it inside the
 * host adapter namespace while preserving the standard Os.h public name. */
#define ApplicationType Os_Win32ApplicationType
#define boolean         Os_Win32Boolean
#include <windows.h>
/* MR12 RULE 20.5 VIOLATION: the isolated SDK type alias is withdrawn after importing the native
 * declarations. */
#undef boolean
/* MR12 RULE 20.5 VIOLATION: the isolated SDK type alias is withdrawn after importing the native
 * declarations. */
#undef ApplicationType
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP BOOL Os_HostSetEvent(HANDLE event);
/* Stop the backend after the selected Win64 guard handler captures a stack fault. */
OS_MEMMAP void Os_BackendStackFault(char failed_role);
/** Create the native actor requested by the backend, retaining Win32 ownership semantics. */
OS_MEMMAP HANDLE Os_HostCreateThread(
    LPSECURITY_ATTRIBUTES  attributes,
    SIZE_T                 stack,
    LPTHREAD_START_ROUTINE start,
    LPVOID                 argument,
    DWORD                  flags,
    LPDWORD                id);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Windows.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Windows.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif
#if defined(OS_RESTORE_EVENT_SERVICE) && (OS_RESTORE_EVENT_SERVICE == STD_ON)
#define SetEvent Os_SetEvent
/* MR12 RULE 20.5 VIOLATION: the private restore flag is retired after the OS namespace is restored.
 */
#undef OS_RESTORE_EVENT_SERVICE
#endif
#endif
