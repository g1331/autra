/** @file Bare-metal Cortex-M4/M7 vector table and C runtime startup (Reset_Handler). */
#include "cortex_m_port.h"

#include <stdint.h>

extern uint32 _sidata;
extern uint32 _sdata;
extern uint32 _edata;
extern uint32 _sbss;
extern uint32 _ebss;
extern uint32 _estack_msp;

void Reset_Handler(void);
void HardFault_Handler(void);
void PendSV_Handler(void);
void SysTick_Handler(void);
void IRQ0_Handler(void);
void IRQ1_Handler(void);
void Default_Handler(void);
void Probe_Main(void);

typedef void (*VectorEntryType)(void);

__attribute__((section(".isr_vector"), used)) static const VectorEntryType g_isr_vector[48] = {
    (VectorEntryType)(uintptr_t)&_estack_msp, /* 0: Initial MSP */
    Reset_Handler,                            /* 1: Reset */
    Default_Handler,                          /* 2: NMI */
    HardFault_Handler,                        /* 3: HardFault */
    HardFault_Handler,                        /* 4: MemManage */
    HardFault_Handler,                        /* 5: BusFault */
    HardFault_Handler,                        /* 6: UsageFault */
    0,                                        /* 7: Reserved */
    0,                                        /* 8: Reserved */
    0,                                        /* 9: Reserved */
    0,                                        /* 10: Reserved */
    Default_Handler,                          /* 11: SVCall */
    Default_Handler,                          /* 12: DebugMonitor */
    0,                                        /* 13: Reserved */
    PendSV_Handler,                           /* 14: PendSV */
    SysTick_Handler,                          /* 15: SysTick */
    IRQ0_Handler,                             /* 16: External IRQ0 (ISR2 preempt) */
    IRQ1_Handler,                             /* 17: External IRQ1 (ISR2 deferred) */
    Default_Handler,                          /* 18..47 */
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
};

void Reset_Handler(void)
{
    const uint32 *src = &_sidata;
    uint32 *dst = &_sdata;

    while (dst < &_edata) {
        *dst = *src;
        ++dst;
        ++src;
    }

    uint32 *bss = &_sbss;
    while (bss < &_ebss) {
        *bss = 0U;
        ++bss;
    }

    CortexM_FillMspCanary();
    CortexM_UartInit();
    Probe_Main();
    CortexM_SemihostingExit(1U);
}
