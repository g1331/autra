/** @file Bare-metal ARM Cortex-M4/M7 hardware port interface for the QEMU preemption probe. */
#ifndef AUTRA_CORTEX_M_PORT_H
#define AUTRA_CORTEX_M_PORT_H

#include "Platform_Types.h"

#define CORTEX_M_STACK_CANARY_WORD  0xA55A5AA5UL
#define CORTEX_M_CANARY_GUARD_WORDS 16U

/* Top-3-bit NVIC priorities (bits [7:5]) work identically across 3-bit..8-bit NVIC targets
 * including QEMU mps2-an386 (Cortex-M4, 3 priority bits) and mps2-an500 (Cortex-M7). */
#define CORTEX_M_PRIO_ISR2_HIGH     0x40U
#define CORTEX_M_PRIO_SCHM_MASK     0x40U
#define CORTEX_M_PRIO_ISR2_DEFERRED 0x60U
#define CORTEX_M_PRIO_SYSTICK       0xC0U
#define CORTEX_M_PRIO_PENDSV        0xE0U

#define CORTEX_M_IRQ_PREEMPT  0U
#define CORTEX_M_IRQ_DEFERRED 1U

typedef void (*CortexM_TaskEntryType)(void);

typedef struct {
    uint32 used_bytes;
    uint32 total_bytes;
    boolean canary_intact;
} CortexM_StackReportType;

void CortexM_UartInit(void);
void CortexM_UartPuts(const char *text);
void CortexM_UartPutUint32(uint32 value);
void CortexM_UartPutHex32(uint32 value);

void CortexM_SemihostingExit(uint32 exit_code);

uint32 CortexM_ReadIpsr(void);
uint32 CortexM_ReadControl(void);
uint32 CortexM_ReadBasepri(void);
void CortexM_WriteBasepri(uint32 priority_value);

void CortexM_SchMEnter(void);
void CortexM_SchMExit(void);
uint32 CortexM_SchMGetDepth(void);
uint32 CortexM_SchMGetPeakDepth(void);

void CortexM_NvicConfigureIrq(uint32 irq_number, uint8 priority);
void CortexM_NvicPendIrq(uint32 irq_number);

void CortexM_SysTickConfigure(uint32 reload_ticks);
void CortexM_SysTickStop(void);
uint32 CortexM_GetSysTickCount(void);
uint32 CortexM_GetPendSvSwitchCount(void);

void CortexM_SchedulerRegisterTask(
    uint32 slot,
    uint32 *stack_base,
    uint32 stack_words,
    CortexM_TaskEntryType entry);
void CortexM_SchedulerStart(void);

void CortexM_FillMspCanary(void);
CortexM_StackReportType CortexM_MeasureMspStack(void);
CortexM_StackReportType CortexM_MeasureStackBuffer(const uint32 *stack_base, uint32 stack_words);

void CortexM_SetIrqCallbacks(void (*irq0_cb)(void), void (*irq1_cb)(void));

#endif
