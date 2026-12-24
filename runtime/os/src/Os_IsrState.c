/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_IsrState.c
 *  @module    Os  (OS / Runtime)
 *  @brief     Interrupt nesting, priority masking and ISR reschedule state for
 *             the OS backend.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#include "Os_BackendInternal.h"

#define OS_START_SEC_VAR_INIT_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32 current_interrupt =
    32u; /**< Active vector, 32 means none; port lock; no Init reset. */
#define OS_STOP_SEC_VAR_INIT_32
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_IsrState.c -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_IsrState.c -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

#define OS_START_SEC_CONST_PTR
#include "Os_MemMap.h"
/* MR12 RULE 8.7 VIOLATION: the ARTI observation symbol retains its existing state owner and
 * publication controls. */
OS_MEMMAP const uint32 *const Os_ArtiCurrentIsr =
    &current_interrupt; /**< Fixed ISR identity tool view; C init only, never reset. */
#define OS_STOP_SEC_CONST_PTR
#include "Os_MemMap.h"

typedef struct
{
    uint32              interrupt;
    Os_ErrorContextType error;
} Os_InterruptFrameType;

#define OS_START_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"
OS_MEMMAP static Os_InterruptFrameType
    interrupt_frames[OS_MAX_INTERRUPTS]; /**< Interrupted actor snapshots; port lock; no Init reset.
                                          */
#define OS_STOP_SEC_VAR_CLEARED_64
#include "Os_MemMap.h"

#define OS_START_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"
OS_MEMMAP static uint32 interrupt_depth; /**< Nested ISR frame count; port lock; no Init reset. */

OS_MEMMAP static volatile Os_Atomic32Type
    isr_reschedule; /**< Atomic pending ISR reschedule; no Init reset. */
#define OS_STOP_SEC_VAR_CLEARED_32
#include "Os_MemMap.h"

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP sint32 Os_BackendTakeIsrReschedule(void)
{
    return (InterlockedExchange(&isr_reschedule, 0) != 0) ? 1 : 0;
}

OS_MEMMAP void Os_BackendRequestIsrReschedule(void)
{
    (void)InterlockedExchange(&isr_reschedule, 1);
}

OS_MEMMAP uint32 Os_BackendCurrentIsrValue(void)
{
    return current_interrupt;
}

OS_MEMMAP uint32 Os_BackendInterruptPriority(uint32 interrupt)
{
    uint32 priority = 0u;
    if ((interrupt > OS_CONTROLLED_TICK_INTERRUPT) && (interrupt < OS_MAX_INTERRUPTS) &&
        (Os_Config != NULL))
    {
        priority = (Os_Config->interrupts == NULL) ? OS_MAX_ISR_PRIORITY
                                                   : Os_Config->interrupts->priorities[interrupt];
    }
    else if (interrupt == OS_CONTROLLED_TICK_INTERRUPT)
    {
        priority =
            ((Os_Config != NULL) && (Os_Config->interrupts != NULL)) ? 1u : OS_MAX_ISR_PRIORITY;
    }
    else
    {
        /* Kernel yield and inactive identities cannot preempt an ISR. */
    }
    return priority;
}

OS_MEMMAP sint32 Os_BackendInterruptMaySchedule(uint32 interrupt)
{
    return ((interrupt < OS_MAX_INTERRUPTS) &&
            ((Os_Config->category1_isrs & ((uint32)1u << interrupt)) == 0u))
        ? 1
        : 0;
}

OS_MEMMAP uint32 Os_BackendConfiguredInterrupt(void)
{
    const uint32 interrupt = current_interrupt;
    configASSERT(
        (Os_Config != NULL) && (Os_Config->interrupts != NULL) &&
        (Os_Config->interrupts->entries != NULL) && (interrupt < OS_MAX_INTERRUPTS));
    const Os_IsrEntryType entry = Os_Config->interrupts->entries[interrupt];
    configASSERT(entry != NULL);
    entry();
    /* Automotive services record their reschedule request in the established
     * backend ISR state. Its normal outer exit handles Task selection. */
    return 0u;
}

OS_MEMMAP sint32 Os_BackendHandlerAllowed(uint32 interrupt, uint32 (*handler)(void))
{
    if ((Os_Config != NULL) && (Os_Config->interrupts != NULL) &&
        (Os_Config->interrupts->entries != NULL) && (interrupt < OS_MAX_INTERRUPTS) &&
        (Os_Config->interrupts->entries[interrupt] != NULL))
    {
        return (handler == &Os_BackendConfiguredInterrupt) ? 1 : 0;
    }
    return 1;
}

OS_MEMMAP uint32 Os_BackendCurrentInterrupt(void)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    /* Host controllers run concurrently with the dispatcher and own no ISR. */
    return ((stack != NULL) && (stack->role == 'S')) ? current_interrupt : 32u;
}

OS_MEMMAP void Os_BackendInterruptEnter(uint32 interrupt)
{
    configASSERT(interrupt < OS_MAX_INTERRUPTS);
    configASSERT(interrupt_depth < OS_MAX_INTERRUPTS);
    interrupt_frames[interrupt_depth].interrupt = current_interrupt;
    Os_ErrorContextSave(&interrupt_frames[interrupt_depth].error);
    ++interrupt_depth;
    current_interrupt = interrupt;
    if ((interrupt > OS_CONTROLLED_TICK_INTERRUPT) &&
        (Os_BackendInterruptMaySchedule(interrupt) != 0))
    {
        Os_ArtiIsr((ISRType)interrupt, 0);
    }
}

OS_MEMMAP void Os_BackendInterruptLeave(void)
{
    const Os_ErrorParametersType arguments = {.service_terminate_task = {0u}};
    const uint32                 actor     = OS_MAX_TASKS + current_interrupt;
    configASSERT((interrupt_depth != 0u) && (current_interrupt < OS_MAX_INTERRUPTS));
    if (Os_InterruptDisabled() != 0)
    {
        /* Native ISR dispatch already owns the interrupt mutex and has stopped
         * the automotive Task. Restore only this logical ISR's saved pairs. */
        Os_InterruptRestoreOwner();
        if ((current_interrupt < 32u) && (current_interrupt != OS_KERNEL_YIELD_INTERRUPT) &&
            (current_interrupt != OS_CONTROLLED_TICK_INTERRUPT) &&
            ((Os_Config->category1_isrs & ((uint32)1u << current_interrupt)) == 0u))
        {
            (void)Os_ErrorResult(OSServiceId_InterruptMissingEnd, E_OS_DISABLEDINT, &arguments);
        }
    }
    if (Os_BackendHasOwnedResources(actor) != 0)
    {
        /* Dispatch still owns the native interrupt mutex. Release actual
         * configured resources in LIFO order before reporting the ISR fault. */
        Os_BackendReleaseActorResources(actor);
        (void)Os_ErrorResult(OSServiceId_InterruptMissingEnd, E_OS_RESOURCE, &arguments);
    }
    if ((current_interrupt > OS_CONTROLLED_TICK_INTERRUPT) &&
        (Os_BackendInterruptMaySchedule(current_interrupt) != 0))
    {
        Os_ArtiIsr((ISRType)current_interrupt, 1);
    }
    --interrupt_depth;
    Os_ErrorContextRestore(&interrupt_frames[interrupt_depth].error);
    interrupt_frames[interrupt_depth].error = (Os_ErrorContextType){0};
    current_interrupt                       = interrupt_frames[interrupt_depth].interrupt;
}

OS_MEMMAP sint32 Os_BackendInterruptEnabled(uint32 interrupt)
{
    sint32 allowed = 0;
    /* The private kernel yield is not an application ISR; it must remain
     * available to complete native port critical-section handshakes. */
    if (interrupt == OS_KERNEL_YIELD_INTERRUPT)
    {
        return 1;
    }
    if (Os_BackendInterruptPriority(interrupt) != 0u)
    {
        if (Os_InterruptAllows(interrupt) != 0)
        {
            if (Os_PortInterruptSourceEnabled(interrupt) != 0)
            {
                if ((interrupt < 32u) &&
                    ((Os_Config->category1_isrs & ((uint32)1u << interrupt)) != 0u))
                {
                    allowed = 1;
                }
                else if (
                    (LONG)Os_BackendInterruptPriority(interrupt) > Os_BackendInterruptCeiling())
                {
                    allowed = (Os_HookBlocksCategory2() == 0) ? 1 : 0;
                }
                else
                {
                    /* A category-2 source at or below the current ceiling stays masked. */
                }
            }
        }
    }
    Os_HookObserveTickMasked(interrupt, allowed);
    return allowed;
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
