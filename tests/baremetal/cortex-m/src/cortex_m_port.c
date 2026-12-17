/** @file Bare-metal ARM Cortex-M4/M7 NVIC, BASEPRI, SysTick, PendSV, UART0, and stack port. */
#include "cortex_m_port.h"

#include <stddef.h>
#include <stdint.h>

/* Cortex-M System Control Space (ARMv7-M Architecture Reference Manual). */
#define SCB_ICSR_ADDR      0xE000ED04UL
#define SCB_SHPR3_ADDR     0xE000ED20UL
#define SCB_ICSR_PENDSVSET (1UL << 28U)

#define SYSTICK_CTRL_ADDR   0xE000E010UL
#define SYSTICK_LOAD_ADDR   0xE000E014UL
#define SYSTICK_VAL_ADDR    0xE000E018UL
#define SYSTICK_CTRL_ENABLE (1UL << 0U)
#define SYSTICK_CTRL_TICK   (1UL << 1U)
#define SYSTICK_CTRL_CLKS   (1UL << 2U)

#define NVIC_ISER0_ADDR    0xE000E100UL
#define NVIC_ISPR0_ADDR    0xE000E200UL
#define NVIC_IPR_BASE_ADDR 0xE000E400UL

/* ARM CMSDK APB UART0 on QEMU mps2-an386 / mps2-an500. */
#define UART0_DATA_ADDR    0x40004000UL
#define UART0_STATE_ADDR   0x40004004UL
#define UART0_CTRL_ADDR    0x40004008UL
#define UART0_BAUDDIV_ADDR 0x40004010UL
#define UART0_STATE_TXBF   (1UL << 0U)
#define UART0_CTRL_TX_EN   (1UL << 0U)

#define PROBE_MAX_TASKS   2U
#define SEMIHOST_SYS_EXIT 0x18UL
#define SEMIHOST_EXIT_OK  0x20026UL
#define SEMIHOST_EXIT_ERR 0x20023UL

#define REG32(addr) (*(volatile uint32 *)(uintptr_t)(addr))
#define REG8(addr)  (*(volatile uint8 *)(uintptr_t)(addr))

extern uint32 _sstack_msp;
extern uint32 _estack_msp;

typedef struct {
    uint32 *sp;
    boolean configured;
} CortexM_TaskControlBlockType;

static CortexM_TaskControlBlockType probe_tasks[PROBE_MAX_TASKS];
static uint32 probe_active_task = 0U;
static boolean probe_scheduler_started = FALSE;
static volatile uint32 probe_systick_count = 0U;
static volatile uint32 probe_pendsv_switches = 0U;

static volatile uint32 probe_schm_depth = 0U;
static volatile uint32 probe_schm_peak_depth = 0U;
static volatile uint32 probe_schm_saved_basepri = 0U;

static void (*probe_irq0_callback)(void) = NULL;
static void (*probe_irq1_callback)(void) = NULL;

/* Referenced by naked PendSV_Handler assembly; kept with external linkage. */
uint32 **volatile probe_sp_slot = NULL;
uint32 *CortexM_ScheduleNextSp(void);

static void CortexM_TaskUnexpectedReturn(void)
{
    CortexM_UartPuts("PROBE_FAULT TASK_RETURNED\n");
    CortexM_SemihostingExit(1U);
}

void CortexM_UartInit(void)
{
    REG32(UART0_BAUDDIV_ADDR) = 16U;
    REG32(UART0_CTRL_ADDR) = UART0_CTRL_TX_EN;
}

static void CortexM_UartPutc(char ch)
{
    while ((REG32(UART0_STATE_ADDR) & UART0_STATE_TXBF) != 0U) {
        /* Wait for CMSDK UART0 TX FIFO slot. */
    }
    REG32(UART0_DATA_ADDR) = (uint32)(uint8)ch;
}

void CortexM_UartPuts(const char *text)
{
    if (text == NULL) {
        return;
    }
    while (*text != '\0') {
        CortexM_UartPutc(*text);
        ++text;
    }
}

void CortexM_UartPutUint32(uint32 value)
{
    char digits[12];
    uint32 count = 0U;
    uint32 remaining = value;

    if (remaining == 0U) {
        CortexM_UartPutc('0');
        return;
    }
    while ((remaining > 0U) && (count < 11U)) {
        digits[count] = (char)('0' + (char)(remaining % 10U));
        remaining /= 10U;
        ++count;
    }
    while (count > 0U) {
        --count;
        CortexM_UartPutc(digits[count]);
    }
}

void CortexM_UartPutHex32(uint32 value)
{
    static const char hex_chars[16] = "0123456789ABCDEF";
    CortexM_UartPuts("0x");
    for (uint32 shift = 28U; shift <= 28U; shift -= 4U) {
        const uint32 nibble = (value >> shift) & 0x0FU;
        CortexM_UartPutc(hex_chars[nibble]);
        if (shift == 0U) {
            break;
        }
    }
}

void CortexM_SemihostingExit(uint32 exit_code)
{
    register uint32 op __asm__("r0") = SEMIHOST_SYS_EXIT;
    register uint32 reason __asm__("r1") = (exit_code == 0U) ? SEMIHOST_EXIT_OK : SEMIHOST_EXIT_ERR;
    __asm__ volatile("bkpt #0xAB" : "+r"(op) : "r"(reason) : "memory");
    for (;;) {
        __asm__ volatile("wfi");
    }
}

uint32 CortexM_ReadIpsr(void)
{
    uint32 value = 0U;
    __asm__ volatile("mrs %0, ipsr" : "=r"(value));
    return value;
}

uint32 CortexM_ReadControl(void)
{
    uint32 value = 0U;
    __asm__ volatile("mrs %0, control" : "=r"(value));
    return value;
}

uint32 CortexM_ReadBasepri(void)
{
    uint32 value = 0U;
    __asm__ volatile("mrs %0, basepri" : "=r"(value));
    return value;
}

void CortexM_WriteBasepri(uint32 priority_value)
{
    __asm__ volatile("msr basepri, %0\n"
                     "dsb\n"
                     "isb\n"
                     :
                     : "r"(priority_value)
                     : "memory");
}

void CortexM_SchMEnter(void)
{
    if (probe_schm_depth == 0U) {
        probe_schm_saved_basepri = CortexM_ReadBasepri();
        CortexM_WriteBasepri(CORTEX_M_PRIO_SCHM_MASK);
    }
    probe_schm_depth += 1U;
    if (probe_schm_depth > probe_schm_peak_depth) {
        probe_schm_peak_depth = probe_schm_depth;
    }
}

void CortexM_SchMExit(void)
{
    if (probe_schm_depth == 0U) {
        return;
    }
    probe_schm_depth -= 1U;
    if (probe_schm_depth == 0U) {
        CortexM_WriteBasepri(probe_schm_saved_basepri);
    }
}

uint32 CortexM_SchMGetDepth(void) { return probe_schm_depth; }

uint32 CortexM_SchMGetPeakDepth(void) { return probe_schm_peak_depth; }

void CortexM_NvicConfigureIrq(uint32 irq_number, uint8 priority)
{
    if (irq_number >= 32U) {
        return;
    }
    REG8(NVIC_IPR_BASE_ADDR + irq_number) = priority;
    REG32(NVIC_ISER0_ADDR) = (1UL << irq_number);
    __asm__ volatile("dsb\nisb\n" ::: "memory");
}

void CortexM_NvicPendIrq(uint32 irq_number)
{
    if (irq_number >= 32U) {
        return;
    }
    REG32(NVIC_ISPR0_ADDR) = (1UL << irq_number);
    __asm__ volatile("dsb\nisb\n" ::: "memory");
}

void CortexM_SysTickConfigure(uint32 reload_ticks)
{
    uint32 shpr3 = REG32(SCB_SHPR3_ADDR);
    shpr3 &= 0x0000FFFFUL;
    shpr3 |= ((uint32)CORTEX_M_PRIO_PENDSV << 16U);
    shpr3 |= ((uint32)CORTEX_M_PRIO_SYSTICK << 24U);
    REG32(SCB_SHPR3_ADDR) = shpr3;

    REG32(SYSTICK_CTRL_ADDR) = 0U;
    REG32(SYSTICK_LOAD_ADDR) = reload_ticks;
    REG32(SYSTICK_VAL_ADDR) = 0U;
    REG32(SYSTICK_CTRL_ADDR) = SYSTICK_CTRL_ENABLE | SYSTICK_CTRL_TICK | SYSTICK_CTRL_CLKS;
    __asm__ volatile("dsb\nisb\n" ::: "memory");
}

void CortexM_SysTickStop(void)
{
    REG32(SYSTICK_CTRL_ADDR) = 0U;
    __asm__ volatile("dsb\nisb\n" ::: "memory");
}

uint32 CortexM_GetSysTickCount(void) { return probe_systick_count; }

uint32 CortexM_GetPendSvSwitchCount(void) { return probe_pendsv_switches; }

void CortexM_SchedulerRegisterTask(
    uint32 slot,
    uint32 *stack_base,
    uint32 stack_words,
    CortexM_TaskEntryType entry)
{
    if ((slot >= PROBE_MAX_TASKS) || (stack_base == NULL) || (stack_words < 32U) ||
        (entry == NULL)) {
        return;
    }
    for (uint32 idx = 0U; idx < stack_words; ++idx) {
        stack_base[idx] = CORTEX_M_STACK_CANARY_WORD;
    }
    /* Reserve 16 words (64 bytes, preserving 8-byte AAPCS alignment):
     * [0..7] software-saved R4-R11, [8..15] hardware exception frame R0-R3, R12, LR, PC, xPSR. */
    uint32 *frame = &stack_base[stack_words - 16U];
    frame[0] = 0x04040404UL;
    frame[1] = 0x05050505UL;
    frame[2] = 0x06060606UL;
    frame[3] = 0x07070707UL;
    frame[4] = 0x08080808UL;
    frame[5] = 0x09090909UL;
    frame[6] = 0x10101010UL;
    frame[7] = 0x11111111UL;
    frame[8] = slot;
    frame[9] = 0x01010101UL;
    frame[10] = 0x02020202UL;
    frame[11] = 0x03030303UL;
    frame[12] = 0x12121212UL;
    frame[13] = (uint32)(uintptr_t)CortexM_TaskUnexpectedReturn;
    frame[14] = ((uint32)(uintptr_t)entry) & 0xFFFFFFFEUL;
    frame[15] = 0x01000000UL; /* EPSR.T = 1 (Thumb state). */

    probe_tasks[slot].sp = frame;
    probe_tasks[slot].configured = TRUE;
}

uint32 *CortexM_ScheduleNextSp(void)
{
    if (probe_scheduler_started == FALSE) {
        probe_scheduler_started = TRUE;
        probe_active_task = 0U;
    } else {
        probe_active_task = (probe_active_task + 1U) % PROBE_MAX_TASKS;
    }
    probe_pendsv_switches += 1U;
    probe_sp_slot = &probe_tasks[probe_active_task].sp;
    return probe_tasks[probe_active_task].sp;
}

void CortexM_SchedulerStart(void)
{
    probe_sp_slot = NULL;
    probe_scheduler_started = FALSE;
    REG32(SCB_ICSR_ADDR) = SCB_ICSR_PENDSVSET;
    __asm__ volatile("dsb\nisb\n" ::: "memory");
    for (;;) {
        __asm__ volatile("wfi");
    }
}

void CortexM_FillMspCanary(void)
{
    uint32 current_msp = 0U;
    __asm__ volatile("mrs %0, msp" : "=r"(current_msp));
    const uintptr_t low = (uintptr_t)&_sstack_msp;
    const uintptr_t safe_top = ((uintptr_t)current_msp - 64U) & ~(uintptr_t)7U;
    if (safe_top <= low) {
        return;
    }
    volatile uint32 *cursor = (volatile uint32 *)low;
    const volatile uint32 *limit = (const volatile uint32 *)safe_top;
    while (cursor < limit) {
        *cursor = CORTEX_M_STACK_CANARY_WORD;
        ++cursor;
    }
}

CortexM_StackReportType CortexM_MeasureStackBuffer(const uint32 *stack_base, uint32 stack_words)
{
    CortexM_StackReportType report = {0U, stack_words * 4U, TRUE};
    if ((stack_base == NULL) || (stack_words < CORTEX_M_CANARY_GUARD_WORDS)) {
        report.canary_intact = FALSE;
        return report;
    }
    for (uint32 idx = 0U; idx < CORTEX_M_CANARY_GUARD_WORDS; ++idx) {
        if (stack_base[idx] != CORTEX_M_STACK_CANARY_WORD) {
            report.canary_intact = FALSE;
        }
    }
    uint32 untouched_words = 0U;
    while ((untouched_words < stack_words) &&
           (stack_base[untouched_words] == CORTEX_M_STACK_CANARY_WORD)) {
        ++untouched_words;
    }
    report.used_bytes = (stack_words - untouched_words) * 4U;
    return report;
}

CortexM_StackReportType CortexM_MeasureMspStack(void)
{
    const uintptr_t low = (uintptr_t)&_sstack_msp;
    const uintptr_t high = (uintptr_t)&_estack_msp;
    const uint32 words = (high > low) ? (uint32)((high - low) / 4U) : 0U;
    return CortexM_MeasureStackBuffer((const uint32 *)low, words);
}

void CortexM_SetIrqCallbacks(void (*irq0_cb)(void), void (*irq1_cb)(void))
{
    probe_irq0_callback = irq0_cb;
    probe_irq1_callback = irq1_cb;
}

void SysTick_Handler(void)
{
    probe_systick_count += 1U;
    if (probe_scheduler_started == TRUE) {
        REG32(SCB_ICSR_ADDR) = SCB_ICSR_PENDSVSET;
    }
}

__attribute__((naked)) void PendSV_Handler(void)
{
    __asm__ volatile("cpsid   i                       \n"
                     "ldr     r1, =probe_sp_slot      \n"
                     "ldr     r2, [r1]                \n"
                     "cbz     r2, 1f                  \n"
                     "mrs     r0, psp                 \n"
                     "stmdb   r0!, {r4-r11}           \n"
                     "str     r0, [r2]                \n"
                     "1:                              \n"
                     "push    {r3, lr}                \n"
                     "bl      CortexM_ScheduleNextSp  \n"
                     "pop     {r3, lr}                \n"
                     "ldmia   r0!, {r4-r11}           \n"
                     "msr     psp, r0                 \n"
                     "ldr     lr, =0xFFFFFFFD         \n"
                     "dsb                             \n"
                     "isb                             \n"
                     "cpsie   i                       \n"
                     "bx      lr                      \n");
}

void IRQ0_Handler(void)
{
    if (probe_irq0_callback != NULL) {
        probe_irq0_callback();
    }
}

void IRQ1_Handler(void)
{
    if (probe_irq1_callback != NULL) {
        probe_irq1_callback();
    }
}

void HardFault_Handler(void)
{
    CortexM_UartPuts("PROBE_FAULT HARDFAULT\n");
    CortexM_SemihostingExit(1U);
}

void Default_Handler(void)
{
    CortexM_UartPuts("PROBE_FAULT UNEXPECTED_IRQ ipsr=");
    CortexM_UartPutUint32(CortexM_ReadIpsr());
    CortexM_UartPuts("\n");
    CortexM_SemihostingExit(1U);
}
