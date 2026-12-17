/** @file Bare-metal Cortex-M4/M7 hardware preemption, SchM nesting, and stack boundary probe. */
#include "cortex_m_port.h"

#include "Crc.h"
#include "Det.h"
#include "SchM_Com.h"
#include "SchM_Det.h"

#define PROBE_TASK_STACK_WORDS 512U
#define PROBE_SYSTICK_RELOAD   50000U
#define PROBE_SPIN_LIMIT       2000000U

__attribute__((aligned(8))) static uint32 task_a_stack[PROBE_TASK_STACK_WORDS];
__attribute__((aligned(8))) static uint32 task_b_stack[PROBE_TASK_STACK_WORDS];

static volatile uint32 task_a_runs = 0U;
static volatile uint32 task_b_runs = 0U;
static volatile boolean task_a_on_psp = FALSE;
static volatile boolean task_b_on_psp = FALSE;

static volatile boolean task_in_preempt_window = FALSE;
static volatile uint32 irq0_count = 0U;
static volatile uint32 irq0_preempted_task_count = 0U;
static volatile uint32 irq0_observed_ipsr = 0U;
static volatile uint32 irq1_count = 0U;
static volatile uint32 irq1_observed_ipsr = 0U;

static void Probe_OnIrq0(void)
{
    irq0_count += 1U;
    irq0_observed_ipsr = CortexM_ReadIpsr();
    if (task_in_preempt_window == TRUE) {
        irq0_preempted_task_count += 1U;
    }
}

static void Probe_OnIrq1(void)
{
    irq1_count += 1U;
    irq1_observed_ipsr = CortexM_ReadIpsr();
}

static boolean Probe_RunSysTickAndPendSvCheck(void)
{
    uint32 spins = 0U;
    while (((task_a_runs < 2U) || (task_b_runs < 2U) || (CortexM_GetPendSvSwitchCount() < 4U)) &&
           (spins < PROBE_SPIN_LIMIT)) {
        task_a_runs += 1U;
        if ((CortexM_ReadControl() & 0x02U) != 0U) {
            task_a_on_psp = TRUE;
        }
        for (volatile uint32 delay = 0U; delay < 4000U; ++delay) {
            /* Allow real SysTick timer to fire and trigger PendSV. */
        }
        ++spins;
    }

    CortexM_SysTickStop();

    const uint32 ticks = CortexM_GetSysTickCount();
    const uint32 switches = CortexM_GetPendSvSwitchCount();
    const boolean passed = (ticks >= 4U) && (switches >= 4U) && (task_a_runs >= 2U) &&
        (task_b_runs >= 2U) && (task_a_on_psp == TRUE) && (task_b_on_psp == TRUE);

    CortexM_UartPuts("CHECK SYSTICK_PENDSV ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" ticks=");
    CortexM_UartPutUint32(ticks);
    CortexM_UartPuts(" switches=");
    CortexM_UartPutUint32(switches);
    CortexM_UartPuts(" task_a=");
    CortexM_UartPutUint32(task_a_runs);
    CortexM_UartPuts(" task_b=");
    CortexM_UartPutUint32(task_b_runs);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean Probe_RunNvicAndBasepriPreemptionCheck(void)
{
    irq0_count = 0U;
    irq0_preempted_task_count = 0U;
    irq0_observed_ipsr = 0U;
    irq1_count = 0U;
    irq1_observed_ipsr = 0U;

    const uint32 task_ipsr_before = CortexM_ReadIpsr();

    /* 1. Direct ISR2 preemption of running PSP Task A with BASEPRI = 0. */
    CortexM_WriteBasepri(0U);
    task_in_preempt_window = TRUE;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    task_in_preempt_window = FALSE;
    const uint32 after_direct_irq0 = irq0_count;

    /* 2. Hardware BASEPRI selective masking: BASEPRI = 0x60 masks IRQ1 (0x60) while
     *    allowing higher-priority IRQ0 (0x40) to preempt immediately. */
    CortexM_WriteBasepri(CORTEX_M_PRIO_ISR2_DEFERRED);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    const uint32 irq1_while_masked = irq1_count;

    task_in_preempt_window = TRUE;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    task_in_preempt_window = FALSE;
    const uint32 irq0_above_basepri = irq0_count;

    /* 3. Unmasking BASEPRI = 0 must immediately deliver the pending IRQ1. */
    CortexM_WriteBasepri(0U);
    const uint32 irq1_after_unmask = irq1_count;
    const uint32 task_ipsr_after = CortexM_ReadIpsr();

    const boolean passed = (task_ipsr_before == 0U) && (task_ipsr_after == 0U) &&
        (after_direct_irq0 == 1U) && (irq1_while_masked == 0U) && (irq0_above_basepri == 2U) &&
        (irq0_preempted_task_count == 2U) && (irq0_observed_ipsr == 16U) &&
        (irq1_after_unmask == 1U) && (irq1_observed_ipsr == 17U);

    CortexM_UartPuts("CHECK NVIC_BASEPRI_PREEMPT ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" irq0=");
    CortexM_UartPutUint32(irq0_count);
    CortexM_UartPuts(" irq1=");
    CortexM_UartPutUint32(irq1_count);
    CortexM_UartPuts(" ipsr=");
    CortexM_UartPutUint32(irq0_observed_ipsr);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean Probe_RunSchMNestingCheck(void)
{
    irq1_count = 0U;

    SchM_Enter_Det_DET_STATE();
    const uint32 basepri_outer = CortexM_ReadBasepri();
    SchM_Enter_Com_COM_STATE();
    const uint32 depth_nested = CortexM_SchMGetDepth();

    /* Pend IRQ1 (prio 0x60, masked by SchM BASEPRI 0x40) while doubly nested. */
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    const uint32 irq1_in_inner = irq1_count;

    /* Inner exit must NOT unmask BASEPRI or allow IRQ1 to preempt early. */
    SchM_Exit_Com_COM_STATE();
    const uint32 basepri_after_inner = CortexM_ReadBasepri();
    const uint32 irq1_after_inner = irq1_count;

    /* Outer exit restores BASEPRI = 0 and pending IRQ1 must preempt immediately. */
    SchM_Exit_Det_DET_STATE();
    const uint32 basepri_after_outer = CortexM_ReadBasepri();
    const uint32 irq1_after_outer = irq1_count;

    const boolean passed = (basepri_outer == CORTEX_M_PRIO_SCHM_MASK) && (depth_nested == 2U) &&
        (irq1_in_inner == 0U) && (basepri_after_inner == CORTEX_M_PRIO_SCHM_MASK) &&
        (irq1_after_inner == 0U) && (basepri_after_outer == 0U) && (irq1_after_outer == 1U) &&
        (CortexM_SchMGetDepth() == 0U);

    CortexM_UartPuts("CHECK SCHM_NESTING ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" depth_peak=");
    CortexM_UartPutUint32(CortexM_SchMGetPeakDepth());
    CortexM_UartPuts(" deferred_before_outer=");
    CortexM_UartPutUint32(irq1_after_inner);
    CortexM_UartPuts(" fired_after_outer=");
    CortexM_UartPutUint32(irq1_after_outer);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean Probe_RunBswSmokeCheck(void)
{
    static const uint8 check_vector[9] = {
        0x31U,
        0x32U,
        0x33U,
        0x34U,
        0x35U,
        0x36U,
        0x37U,
        0x38U,
        0x39U,
    };

    Det_Init(NULL_PTR);
    const uint8 crc8 = Crc_CalculateCRC8(check_vector, 9U, 0xA5U, TRUE);
    const uint32 crc32 = Crc_CalculateCRC32(check_vector, 9U, 0xA5U, TRUE);
    const boolean passed = (crc8 == 0x4BU) && (crc32 == 0xCBF43926UL);

    CortexM_UartPuts("CHECK BSW_SMOKE ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" crc8=");
    CortexM_UartPutUint32((uint32)crc8);
    CortexM_UartPuts(" crc32=");
    CortexM_UartPutUint32(crc32);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean Probe_RunStackBoundaryCheck(void)
{
    const CortexM_StackReportType msp = CortexM_MeasureMspStack();
    const CortexM_StackReportType task_a =
        CortexM_MeasureStackBuffer(task_a_stack, PROBE_TASK_STACK_WORDS);
    const CortexM_StackReportType task_b =
        CortexM_MeasureStackBuffer(task_b_stack, PROBE_TASK_STACK_WORDS);

    const boolean passed = (msp.canary_intact == TRUE) && (task_a.canary_intact == TRUE) &&
        (task_b.canary_intact == TRUE) && (msp.used_bytes > 0U) &&
        (msp.used_bytes < msp.total_bytes) && (task_a.used_bytes > 0U) &&
        (task_a.used_bytes < task_a.total_bytes) && (task_b.used_bytes > 0U) &&
        (task_b.used_bytes < task_b.total_bytes);

    CortexM_UartPuts("CHECK STACK_BOUNDARY ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" msp_used=");
    CortexM_UartPutUint32(msp.used_bytes);
    CortexM_UartPuts(" msp_total=");
    CortexM_UartPutUint32(msp.total_bytes);
    CortexM_UartPuts(" task_a_used=");
    CortexM_UartPutUint32(task_a.used_bytes);
    CortexM_UartPuts(" task_a_total=");
    CortexM_UartPutUint32(task_a.total_bytes);
    CortexM_UartPuts(" task_b_used=");
    CortexM_UartPutUint32(task_b.used_bytes);
    CortexM_UartPuts(" task_b_total=");
    CortexM_UartPutUint32(task_b.total_bytes);
    CortexM_UartPuts("\n");
    return passed;
}

static void Probe_TaskA(void)
{
    uint32 passed = 0U;
    uint32 failed = 0U;

    if (Probe_RunSysTickAndPendSvCheck() == TRUE) {
        passed += 1U;
    } else {
        failed += 1U;
    }
    if (Probe_RunNvicAndBasepriPreemptionCheck() == TRUE) {
        passed += 1U;
    } else {
        failed += 1U;
    }
    if (Probe_RunSchMNestingCheck() == TRUE) {
        passed += 1U;
    } else {
        failed += 1U;
    }
    if (Probe_RunBswSmokeCheck() == TRUE) {
        passed += 1U;
    } else {
        failed += 1U;
    }
    if (Probe_RunStackBoundaryCheck() == TRUE) {
        passed += 1U;
    } else {
        failed += 1U;
    }

    CortexM_UartPuts("PROBE_SUMMARY ");
    CortexM_UartPuts((failed == 0U) ? "PASS" : "FAIL");
    CortexM_UartPuts(" passed=");
    CortexM_UartPutUint32(passed);
    CortexM_UartPuts(" failed=");
    CortexM_UartPutUint32(failed);
    CortexM_UartPuts("\n");

    CortexM_SemihostingExit((failed == 0U) ? 0U : 1U);
}

static void Probe_TaskB(void)
{
    for (;;) {
        task_b_runs += 1U;
        if ((CortexM_ReadControl() & 0x02U) != 0U) {
            task_b_on_psp = TRUE;
        }
        for (volatile uint32 delay = 0U; delay < 4000U; ++delay) {
            /* Exercise stack and wait for SysTick-driven PendSV switch back to Task A. */
        }
    }
}

void Probe_Main(void)
{
    CortexM_UartPuts("PROBE_BEGIN target=cortex-m machine=mps2-an386\n");

    CortexM_SetIrqCallbacks(Probe_OnIrq0, Probe_OnIrq1);
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_PREEMPT, CORTEX_M_PRIO_ISR2_HIGH);
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_DEFERRED, CORTEX_M_PRIO_ISR2_DEFERRED);

    CortexM_SchedulerRegisterTask(0U, task_a_stack, PROBE_TASK_STACK_WORDS, Probe_TaskA);
    CortexM_SchedulerRegisterTask(1U, task_b_stack, PROBE_TASK_STACK_WORDS, Probe_TaskB);

    CortexM_SysTickConfigure(PROBE_SYSTICK_RELOAD);
    CortexM_SchedulerStart();
}
