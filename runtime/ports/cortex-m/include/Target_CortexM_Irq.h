/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_Irq.h
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Encapsulated ARMv7-M interrupt-mask, barrier, and halt
 *             primitives for generic Cortex-M3/M4/M4F/M7 targets.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef TARGET_CORTEXM_IRQ_H
#define TARGET_CORTEXM_IRQ_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include <stdint.h>
#include "Platform_Types.h"
#include "Std_Types.h"

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define TARGET_CORTEXM_SCB_ICSR_ADDR      0xE000ED04UL /**< Architectural ARMv7-M SCB ICSR address (B3.2.4). */
#define TARGET_CORTEXM_SCB_ICSR_PENDSTCLR (1UL << 25U) /**< SCB ICSR PENDSTCLR bit clearing pending SysTick. */
#define TARGET_CORTEXM_SCB_ICSR_PENDSVCLR (1UL << 27U) /**< SCB ICSR PENDSVCLR bit clearing pending PendSV. */
#define TARGET_CORTEXM_SYST_CSR_ADDR      0xE000E010UL /**< Architectural ARMv7-M SysTick CSR address (B3.3.3). */

#ifndef TARGET_CORTEXM_HOST_MOCK
/** Non-ECUC test-harness switch; keep STD_OFF for ARM Cortex-M builds. */
#define TARGET_CORTEXM_HOST_MOCK STD_OFF
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if defined(__arm__) || defined(__thumb__)

/* Encapsulated ARMv7-M architectural register primitives (MISRA C:2012 Directive 4.3
 * and Rule 1.2). All inline assembly is isolated in this header with compiler memory
 * barriers so critical-section memory accesses cannot be hoisted or sunk across edges. */

/** Read the architectural ARMv7-M PRIMASK register.
 * @return Current PRIMASK value (0 when maskable interrupts are enabled, 1 when masked).
 * Preconditions: ARMv7-M privileged execution state.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; reads processor core register without shared state.
 * Ownership: none.
 */
static inline uint32
TargetCortexM_ReadPrimask(void)
{
    uint32 primask = 0u;
    __asm__ volatile("mrs %0, primask" : "=r"(primask) : : "memory");
    return primask;
}

/** Mask all configurable-priority ARMv7-M exceptions (Cat1 and Cat2 IRQs) via PRIMASK.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; executes CPSID i followed by ISB per ARM AN321 section 4.5.
 * Ownership: none.
 */
static inline void
TargetCortexM_DisableIrq(void)
{
    __asm__ volatile("cpsid i\n"
                     "isb\n"
                     :
                     :
                     : "memory");
}

/** Write the architectural ARMv7-M PRIMASK register to restore a saved interrupt state.
 * @param[in] primask Previously captured PRIMASK register value (0 or 1).
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state; caller owns the saved PRIMASK value.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; executes MSR primask followed by ISB with memory clobber.
 * Ownership: none.
 */
static inline void
TargetCortexM_WritePrimask(uint32 primask)
{
    __asm__ volatile("msr primask, %0\n"
                     "isb\n"
                     :
                     : "r"(primask)
                     : "memory");
}

/** Read the architectural ARMv7-M BASEPRI register.
 * @return Current BASEPRI priority threshold (0 means no BASEPRI masking active).
 * Preconditions: ARMv7-M privileged execution state.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; reads processor core register without shared state.
 * Ownership: none.
 */
static inline uint32
TargetCortexM_ReadBasepri(void)
{
    uint32 basepri = 0u;
    __asm__ volatile("mrs %0, basepri" : "=r"(basepri) : : "memory");
    return basepri;
}

/** Write the architectural ARMv7-M BASEPRI priority threshold register.
 * @param[in] basepri Encoded NVIC priority threshold to install (0 disables BASEPRI masking).
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; executes MSR basepri followed by DSB and ISB.
 * Ownership: none.
 */
static inline void
TargetCortexM_WriteBasepri(uint32 basepri)
{
    __asm__ volatile("msr basepri, %0\n"
                     "dsb\n"
                     "isb\n"
                     :
                     : "r"(basepri)
                     : "memory");
}

/** Stop the ARMv7-M SysTick timer and clear any pending SysTick or PendSV exception.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state with interrupts masked via PRIMASK.
 * Context: ShutdownOS quiesce path.
 * Reentrancy: non-reentrant; writes architectural SCS registers SYST_CSR and SCB_ICSR.
 * Ownership: none.
 */
static inline void
TargetCortexM_QuiesceSysTickAndPendSv(void)
{
    volatile uint32 *const syst_csr = (volatile uint32 *)(uintptr_t)TARGET_CORTEXM_SYST_CSR_ADDR;
    volatile uint32 *const scb_icsr = (volatile uint32 *)(uintptr_t)TARGET_CORTEXM_SCB_ICSR_ADDR;

    *syst_csr = 0u;
    *scb_icsr = (uint32)(TARGET_CORTEXM_SCB_ICSR_PENDSVCLR | TARGET_CORTEXM_SCB_ICSR_PENDSTCLR);
    __asm__ volatile("dsb\n"
                     "isb\n"
                     :
                     :
                     : "memory");
}

/** Execute a single architectural ARMv7-M Wait For Interrupt (WFI) instruction.
 * @par Return
 * None.
 * Preconditions: Caller manages PRIMASK and loop enclosure per ARMv7-M ARM B1.5.18.
 * Context: ShutdownOS endless halt loop.
 * Reentrancy: reentrant; single architectural sleep instruction with memory barrier.
 * Ownership: none.
 */
static inline void
TargetCortexM_WaitForInterrupt(void)
{
    __asm__ volatile("wfi" : : : "memory");
}

#elif (TARGET_CORTEXM_HOST_MOCK == STD_ON)

/** Read the mocked PRIMASK register in host unit tests.
 * @return Current simulated PRIMASK value (0 or 1).
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
uint32 TargetCortexM_ReadPrimask(void);

/** Mask interrupts in the host unit-test mock.
 * @par Return
 * None.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
void TargetCortexM_DisableIrq(void);

/** Write the mocked PRIMASK register in host unit tests.
 * @param[in] primask Saved PRIMASK value to restore.
 * @par Return
 * None.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
void TargetCortexM_WritePrimask(uint32 primask);

/** Read the mocked BASEPRI register in host unit tests.
 * @return Current simulated BASEPRI threshold.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
uint32 TargetCortexM_ReadBasepri(void);

/** Write the mocked BASEPRI register in host unit tests.
 * @param[in] basepri Priority threshold to install.
 * @par Return
 * None.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
void TargetCortexM_WriteBasepri(uint32 basepri);

/** Record SysTick stop and PendSV clear in the host unit-test mock.
 * @par Return
 * None.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
void TargetCortexM_QuiesceSysTickAndPendSv(void);

/** Observe one WFI iteration in the host unit-test mock.
 * @par Return
 * None.
 * Preconditions: Host unit-test harness provides the mock implementation.
 * Context: Host unit-test execution only.
 * Reentrancy: non-reentrant; single-threaded test harness.
 * Ownership: none.
 */
void TargetCortexM_WaitForInterrupt(void);

#else
#error "Target_CortexM_Irq.h requires an ARM Cortex-M compiler target."
#endif

#endif
