/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_TestHooks.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Unified test-only observer and fault-injection hooks for the OS
 *             backend.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_OS_TEST_HOOKS_H
#define AUTOSAR_OS_TEST_HOOKS_H
#include "Os_Backend.h"

#if defined(OS_TIME_TESTS) && (OS_TIME_TESTS == STD_ON)
static inline void Os_HookObserveTickMasked(uint32 interrupt, sint32 allowed)
{
    if ((interrupt == OS_CONTROLLED_TICK_INTERRUPT) && (allowed == 0))
    {
        Os_TimeTestMasked();
    }
}

static inline void Os_HookObserveReadyQuery(void)
{
    Os_TimeTestBeforeReady();
}
#else
static inline void Os_HookObserveTickMasked(uint32 interrupt, sint32 allowed)
{
    (void)interrupt;
    (void)allowed;
}

static inline void Os_HookObserveReadyQuery(void)
{
}
#endif

#if (defined(OS_ACTIVATION_TESTS) && (OS_ACTIVATION_TESTS == STD_ON)) || \
    (defined(OS_FINISH_TESTS) && (OS_FINISH_TESTS == STD_ON)) ||         \
    (defined(OS_RESOURCE_TESTS) && (OS_RESOURCE_TESTS == STD_ON)) ||     \
    (defined(OS_EVENT_TESTS) && (OS_EVENT_TESTS == STD_ON))
static inline void Os_HookObserveTransition(void)
{
    const Os_NativeStackType *stack = Os_StackCurrent();
    if ((Os_TargetReady() != 0) && (stack != NULL) &&
        ((stack->role == 'T') || (stack->role == 'S')))
    {
        Os_TestObserve();
    }
}
#else
static inline void Os_HookObserveTransition(void)
{
}
#endif

#if defined(OS_ARTI_TESTS) && (OS_ARTI_TESTS == STD_ON)
static inline void Os_HookObserveShutdown(void)
{
    Os_ArtiTestShutdownObserved();
}
#else
static inline void Os_HookObserveShutdown(void)
{
}
#endif

#if defined(OS_STACK_TESTS) && (OS_STACK_TESTS == STD_ON)
static inline void Os_HookObserveStackClose(void)
{
    void Os_StackTestBeforeClose(void);
    Os_StackTestBeforeClose();
}

static inline void Os_HookObserveIdleStack(void)
{
    void Os_StackTestIdle(void);
    Os_StackTestIdle();
}
#else
static inline void Os_HookObserveStackClose(void)
{
}

static inline void Os_HookObserveIdleStack(void)
{
}
#endif

#if defined(OS_ACTIVATION_TESTS) && (OS_ACTIVATION_TESTS == STD_ON)
static inline void Os_HookObserveActivationClose(void)
{
    Os_TestBeforeClose();
}

static inline void Os_HookObserveActivationLock(void)
{
    Os_TestBeforeActivationLock();
}

static inline void Os_HookObserveActivationAdmission(uint32 phase)
{
    Os_TestAtActivationAdmission(phase);
}
#else
static inline void Os_HookObserveActivationClose(void)
{
}

static inline void Os_HookObserveActivationLock(void)
{
}

static inline void Os_HookObserveActivationAdmission(uint32 phase)
{
    (void)phase;
}
#endif

#if defined(OS_FINISH_TESTS) && (OS_FINISH_TESTS == STD_ON)
static inline void Os_HookObserveFinishBoundary(uint32 phase)
{
    Os_TestFinishBoundary(phase);
}
#else
static inline void Os_HookObserveFinishBoundary(uint32 phase)
{
    (void)phase;
}
#endif

#if defined(OS_IDLE_TESTS) && (OS_IDLE_TESTS == STD_ON)
static inline void Os_HookObserveIdle(void)
{
    Os_TestIdleObserved();
}
#else
static inline void Os_HookObserveIdle(void)
{
}
#endif

#endif
