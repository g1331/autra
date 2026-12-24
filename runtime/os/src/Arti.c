/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Arti.c
 *  @module    Os  (OS / Runtime)
 *  @brief     ARTI event buffer with lock-free slot reservation; read only
 *             after shutdown.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Arti.h"
#include "Os_Host.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(OS_AR_RELEASE_MAJOR_VERSION) || !defined(OS_AR_RELEASE_MINOR_VERSION)
#error "Arti.c -> Os_Host.h: missing AUTOSAR release"
#elif (OS_AR_RELEASE_MAJOR_VERSION != 4U) || (OS_AR_RELEASE_MINOR_VERSION != 10U)
#error "Arti.c -> Os_Host.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP Arti_EventType Arti_Events[ARTI_EVENT_CAPACITY]; /**< Reserved slots, atomically
                                                published; Arti_Init clears flags. */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Arti.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Arti.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif
#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP volatile Arti_Atomic32Type
    Arti_EventCount; /**< Atomic slot reservations; Arti_Init resets. */

OS_MEMMAP volatile Arti_Atomic32Type
    Arti_EventsDropped; /**< Atomic saturated drop count; Arti_Init resets. */

OS_MEMMAP volatile Arti_Atomic32Type
    Arti_DevelopmentError; /**< Atomic latest tool error; Arti_Init resets. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
#define OS_START_SEC_VAR_CLEARED_TLS_64
#include "Os_MemMap.h"
OS_MEMMAP static OS_HOST_THREAD_LOCAL Arti_AddressCaptureType
    captured_address; /**< Actor TLS capture; Arti_Init clears calling-actor validity. */
#define OS_STOP_SEC_VAR_CLEARED_TLS_64
#include "Os_MemMap.h"
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void Arti_CaptureAddress(uintptr_t address)
{
    captured_address.address = address;
    captured_address.valid   = 1u;
}

OS_MEMMAP void Arti_CaptureServiceStatus(uint32_t status)
{
    captured_address.service_status = status;
    captured_address.status_valid   = 1u;
}

OS_MEMMAP Arti_AddressCaptureType Arti_SaveAddressCapture(void)
{
    const Arti_AddressCaptureType saved = captured_address;
    captured_address.valid              = 0u;
    captured_address.status_valid       = 0u;
    return saved;
}

OS_MEMMAP void Arti_RestoreAddressCapture(Arti_AddressCaptureType capture)
{
    captured_address = capture;
}

OS_MEMMAP void Arti_Init(void)
{
    /* Called before automotive actors exist. Payload bytes outside published
     * slots are inaccessible; only publication flags need clearing. */
    Arti_EventCount               = 0;
    Arti_EventsDropped            = 0;
    Arti_DevelopmentError         = 0;
    captured_address.valid        = 0u;
    captured_address.status_valid = 0u;
    for (size_t i = 0u; i < ARTI_EVENT_CAPACITY; ++i)
    {
        Arti_Events[i].published = 0;
    }
}

OS_MEMMAP void Arti_Record(
    const char *context,
    const char *class_name,
    const char *instance,
    const char *event,
    uint32_t    instance_parameter,
    uint32_t    event_parameter)
{
    /* Slot reservation never waits for an actor that may be preempted or have
     * a damaged native stack. Read the buffer only after OS shutdown/quiescence;
     * the reservation count is not a concurrent publication protocol. */
    LONG slot = InterlockedCompareExchange(&Arti_EventCount, 0, 0);
    /* Count is monotonic while actors exist, so contention can cause at most
     * ARTI_EVENT_CAPACITY retries; reservation does not overflow or spin on a
     * suspended owner. Reinitializing during execution is outside the API. */
    while (slot < (LONG)ARTI_EVENT_CAPACITY)
    {
        const LONG observed = InterlockedCompareExchange(&Arti_EventCount, slot + 1, slot);
        if (observed == slot)
        {
            break;
        }
        slot = observed;
    }
    if (slot < (LONG)ARTI_EVENT_CAPACITY)
    {
        Arti_Events[slot].context            = context;
        Arti_Events[slot].class_name         = class_name;
        Arti_Events[slot].instance           = instance;
        Arti_Events[slot].event              = event;
        Arti_Events[slot].instance_parameter = instance_parameter;
        Arti_Events[slot].event_parameter    = event_parameter;
        Arti_Events[slot].event_address      = captured_address.address;
        Arti_Events[slot].address_valid      = captured_address.valid;
        Arti_Events[slot].service_status     = captured_address.service_status;
        Arti_Events[slot].status_valid       = captured_address.status_valid;
        (void)InterlockedExchange(&Arti_Events[slot].published, 1);
    }
    else
    {
        LONG dropped = InterlockedCompareExchange(&Arti_EventsDropped, 0, 0);
        /* Saturate the four-byte native cell rather than wrap its drop count. */
        while (dropped < INT32_MAX)
        {
            const LONG previous =
                InterlockedCompareExchange(&Arti_EventsDropped, dropped + 1, dropped);
            if (previous == dropped)
            {
                break;
            }
            dropped = previous;
        }
    }
    captured_address.valid        = 0u;
    captured_address.status_valid = 0u;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
