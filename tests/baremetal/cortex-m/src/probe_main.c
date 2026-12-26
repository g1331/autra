/** @file Bare-metal Cortex-M4/M7 hardware preemption, unified SchM PRIMASK, stack, and ShutdownOS probe. */
#include "cortex_m_port.h"

#include "Crc.h"
#include "Det.h"
#include "Os.h"
#include "SchM_CanIf.h"
#include "SchM_Com.h"
#include "SchM_Det.h"
#include "Target_CortexM_Irq.h"
#include "Target_CortexM_Os.h"
#include "Target_CortexM_SchM.h"

#define PROBE_TASK_STACK_WORDS 512U
#define PROBE_SYSTICK_RELOAD   50000U
#define PROBE_SPIN_LIMIT       2000000U

typedef enum
{
    PROBE_IRQ_MODE_BASIC            = 0U,
    PROBE_IRQ_MODE_MUTEX            = 1U,
    PROBE_IRQ_MODE_CAT2_NESTED_CAT1 = 2U
} Probe_IrqModeType;

__attribute__((aligned(8))) static uint32 task_a_stack[PROBE_TASK_STACK_WORDS];
__attribute__((aligned(8))) static uint32 task_b_stack[PROBE_TASK_STACK_WORDS];

static volatile uint32  task_a_runs   = 0U;
static volatile uint32  task_b_runs   = 0U;
static volatile boolean task_a_on_psp = FALSE;
static volatile boolean task_b_on_psp = FALSE;

static volatile Probe_IrqModeType irq_mode                  = PROBE_IRQ_MODE_BASIC;
static volatile boolean           task_in_preempt_window    = FALSE;
static volatile uint32            irq0_count                = 0U;
static volatile uint32            irq0_preempted_task_count = 0U;
static volatile uint32            irq0_observed_ipsr        = 0U;
static volatile uint32            irq1_count                = 0U;
static volatile uint32            irq1_observed_ipsr        = 0U;

static volatile uint32 shared_seq_a                  = 0U;
static volatile uint32 shared_seq_b                  = 0U;
static volatile uint32 shared_torn_reads             = 0U;
static volatile uint32 cat1_preempted_cat2_inside_cs = 0U;
static volatile uint32 cat1_preempted_cat2_after_cs  = 0U;

static volatile uint32     probe_passed_total      = 0U;
static volatile uint32     probe_failed_total      = 0U;
static volatile boolean    shutdown_hook_called    = FALSE;
static volatile StatusType shutdown_hook_error     = E_OK;
static volatile boolean    shutdown_returned       = FALSE;
static volatile uint32     shutdown_systick_before = 0U;
static volatile uint32     shutdown_primask_iter1  = 0U;

static void
Probe_OnIrq0(void)
{
    irq0_count += 1U;
    irq0_observed_ipsr = CortexM_ReadIpsr();

    if (irq_mode == PROBE_IRQ_MODE_BASIC)
    {
        if (task_in_preempt_window == TRUE)
        {
            irq0_preempted_task_count += 1U;
        }
    }
    else if (irq_mode == PROBE_IRQ_MODE_MUTEX)
    {
        SchM_Enter_Com_COM_STATE();
        if (shared_seq_a != shared_seq_b)
        {
            shared_torn_reads += 1U;
        }
        shared_seq_a += 1U;
        shared_seq_b += 1U;
        SchM_Exit_Com_COM_STATE();
    }
    else
    {
        SchM_Enter_CanIf_CANIF_STATE();
        if (shared_seq_a != shared_seq_b)
        {
            shared_torn_reads += 1U;
        }
        shared_seq_a += 1U;
        shared_seq_b += 1U;
        SchM_Exit_CanIf_CANIF_STATE();
    }
}

static void
Probe_OnIrq1(void)
{
    irq1_count += 1U;
    irq1_observed_ipsr = CortexM_ReadIpsr();

    if (irq_mode == PROBE_IRQ_MODE_MUTEX)
    {
        SchM_Enter_Com_COM_STATE();
        if (shared_seq_a != shared_seq_b)
        {
            shared_torn_reads += 1U;
        }
        shared_seq_a += 1U;
        shared_seq_b += 1U;
        SchM_Exit_Com_COM_STATE();
    }
    else if (irq_mode == PROBE_IRQ_MODE_CAT2_NESTED_CAT1)
    {
        /* Cat2 holds SchM_Enter_Com_COM_STATE: Cat1 IRQ0 (0x20) MUST NOT preempt until Exit. */
        const uint32 irq0_before = irq0_count;
        SchM_Enter_Com_COM_STATE();
        shared_seq_a += 1U;
        CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
        if (irq0_count != irq0_before)
        {
            cat1_preempted_cat2_inside_cs += 1U;
        }
        shared_seq_b += 1U;
        SchM_Exit_Com_COM_STATE();

        /* Immediately upon outermost Exit, Cat1 IRQ0 must have preempted Cat2 IRQ1. */
        if (irq0_count == (irq0_before + 1U))
        {
            cat1_preempted_cat2_after_cs += 1U;
        }

        /* Second Cat2 critical section after Cat1 returns cleanly. */
        SchM_Enter_Com_COM_STATE();
        if (shared_seq_a != shared_seq_b)
        {
            shared_torn_reads += 1U;
        }
        shared_seq_a += 1U;
        shared_seq_b += 1U;
        SchM_Exit_Com_COM_STATE();
    }
    else
    {
        /* Basic mode records count and IPSR only. */
    }
}

static void
Probe_RecordResult(boolean passed)
{
    if (passed == TRUE)
    {
        probe_passed_total += 1U;
    }
    else
    {
        probe_failed_total += 1U;
    }
}

static boolean
Probe_RunSysTickAndPendSvCheck(void)
{
    uint32 spins = 0U;
    while (((task_a_runs < 2U) || (task_b_runs < 2U) || (CortexM_GetPendSvSwitchCount() < 4U)) &&
           (spins < PROBE_SPIN_LIMIT))
    {
        task_a_runs += 1U;
        if ((CortexM_ReadControl() & 0x02U) != 0U)
        {
            task_a_on_psp = TRUE;
        }
        for (volatile uint32 delay = 0U; delay < 4000U; ++delay)
        {
            /* Allow real SysTick timer to fire and trigger PendSV. */
        }
        ++spins;
    }

    CortexM_SysTickStop();

    const uint32  ticks    = CortexM_GetSysTickCount();
    const uint32  switches = CortexM_GetPendSvSwitchCount();
    const boolean passed   = (ticks >= 4U) && (switches >= 4U) && (task_a_runs >= 2U) && (task_b_runs >= 2U) &&
        (task_a_on_psp == TRUE) && (task_b_on_psp == TRUE);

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

static boolean
Probe_RunNvicAndBasepriPreemptionCheck(void)
{
    irq_mode                  = PROBE_IRQ_MODE_BASIC;
    irq0_count                = 0U;
    irq0_preempted_task_count = 0U;
    irq0_observed_ipsr        = 0U;
    irq1_count                = 0U;
    irq1_observed_ipsr        = 0U;

    const uint32 task_ipsr_before = CortexM_ReadIpsr();

    /* 1. Direct ISR2 preemption of running PSP Task A with BASEPRI = 0. */
    CortexM_WriteBasepri(0U);
    task_in_preempt_window = TRUE;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    task_in_preempt_window      = FALSE;
    const uint32 after_direct_0 = irq0_count;

    /* 2. Hardware BASEPRI selective masking: BASEPRI = 0x60 masks IRQ1 (0x60) while
     *    allowing higher-priority IRQ0 (0x40) to preempt immediately. */
    CortexM_WriteBasepri(CORTEX_M_PRIO_ISR2_DEFERRED);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    const uint32 irq1_masked = irq1_count;

    task_in_preempt_window = TRUE;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    task_in_preempt_window       = FALSE;
    const uint32 irq0_above_mask = irq0_count;

    /* 3. Unmasking BASEPRI = 0 must immediately deliver the pending IRQ1. */
    CortexM_WriteBasepri(0U);
    const uint32 irq1_unmasked   = irq1_count;
    const uint32 task_ipsr_after = CortexM_ReadIpsr();

    const boolean passed = (task_ipsr_before == 0U) && (task_ipsr_after == 0U) && (after_direct_0 == 1U) &&
        (irq1_masked == 0U) && (irq0_above_mask == 2U) && (irq0_preempted_task_count == 2U) &&
        (irq0_observed_ipsr == 16U) && (irq1_unmasked == 1U) && (irq1_observed_ipsr == 17U);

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

static boolean
Probe_RunSchMPrimaskPreserveCheck(void)
{
    /* Reconfigure IRQ0 as true Cat1 (0x20 < Cat2 0x40) and IRQ1 as Cat2 (0x60). */
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_PREEMPT, CORTEX_M_PRIO_ISR1_CAT1);
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_DEFERRED, CORTEX_M_PRIO_ISR2_DEFERRED);
    irq_mode   = PROBE_IRQ_MODE_BASIC;
    irq0_count = 0U;
    irq1_count = 0U;

    /* A. Outer PRIMASK=1 must be preserved across nested SchM_Enter/SchM_Exit. */
    TargetCortexM_DisableIrq();
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    SchM_Exit_Com_COM_STATE();
    SchM_Exit_Det_DET_STATE();
    const uint32 primask_kept = TargetCortexM_ReadPrimask();
    const uint32 irq0_blocked = irq0_count;
    const uint32 irq1_blocked = irq1_count;
    const uint32 depth_after  = TargetCortexM_SchMGetDepth();
    TargetCortexM_WritePrimask(0U);
    const uint32 irq0_released = irq0_count;
    const uint32 irq1_released = irq1_count;

    /* B. Strictly non-nesting DisableAllInterrupts/EnableAllInterrupts + nested SchM. */
    irq0_count = 0U;
    DisableAllInterrupts();
    DisableAllInterrupts();
    SchM_Enter_CanIf_CANIF_STATE();
    SchM_Exit_CanIf_CANIF_STATE();
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    const uint32 disable_kept_pm = TargetCortexM_ReadPrimask();
    const uint32 disable_irq0    = irq0_count;
    EnableAllInterrupts();
    const uint32 enable_pm   = TargetCortexM_ReadPrimask();
    const uint32 enable_irq0 = irq0_count;
    EnableAllInterrupts();

    /* C. Unmatched SchM_Exit at depth 0 under PRIMASK=1 must not underflow or unmask. */
    const uint32 unmatched_before = TargetCortexM_SchMGetUnmatchedExits();
    TargetCortexM_DisableIrq();
    SchM_Exit_Det_DET_STATE();
    const uint32 unmatched_pm    = TargetCortexM_ReadPrimask();
    const uint32 unmatched_after = TargetCortexM_SchMGetUnmatchedExits();
    TargetCortexM_WritePrimask(0U);

    /* D. SuspendOSInterrupts must preserve an already stricter BASEPRI (0x20 < 0x40). */
    CortexM_WriteBasepri(CORTEX_M_PRIO_ISR1_CAT1);
    SuspendOSInterrupts();
    const uint32 stricter_bp_held = CortexM_ReadBasepri();
    ResumeOSInterrupts();
    const uint32 stricter_bp_restored = CortexM_ReadBasepri();
    CortexM_WriteBasepri(0U);

    const boolean passed = (primask_kept == 1U) && (irq0_blocked == 0U) && (irq1_blocked == 0U) &&
        (depth_after == 0U) && (irq0_released == 1U) && (irq1_released == 1U) && (disable_kept_pm == 1U) &&
        (disable_irq0 == 0U) && (enable_pm == 0U) && (enable_irq0 == 1U) && (unmatched_pm == 1U) &&
        (unmatched_after == (unmatched_before + 1U)) && (stricter_bp_held == CORTEX_M_PRIO_ISR1_CAT1) &&
        (stricter_bp_restored == CORTEX_M_PRIO_ISR1_CAT1);

    CortexM_UartPuts("CHECK SCHM_PRIMASK_PRESERVE ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" primask_kept=");
    CortexM_UartPutUint32(primask_kept);
    CortexM_UartPuts(" unmatched=");
    CortexM_UartPutUint32(unmatched_after);
    CortexM_UartPuts(" stricter_basepri=");
    CortexM_UartPutHex32(stricter_bp_held);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean
Probe_RunSchMReverseNestingCheck(void)
{
    irq_mode                        = PROBE_IRQ_MODE_BASIC;
    const uint32 violations_initial = TargetCortexM_SchMGetOrderViolations();

    /* A. 3-level LIFO reverse-order nesting (SWS_Rte_07252): Det -> Com -> CanIf. */
    irq0_count = 0U;
    irq1_count = 0U;
    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    SchM_Enter_CanIf_CANIF_STATE();
    const uint32 depth_3 = TargetCortexM_SchMGetDepth();
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    SchM_Exit_CanIf_CANIF_STATE();
    const uint32 pm_d2  = TargetCortexM_ReadPrimask();
    const uint32 irq_d2 = irq0_count + irq1_count;
    SchM_Exit_Com_COM_STATE();
    const uint32 pm_d1  = TargetCortexM_ReadPrimask();
    const uint32 irq_d1 = irq0_count + irq1_count;
    SchM_Exit_Det_DET_STATE();
    const uint32 pm_d0      = TargetCortexM_ReadPrimask();
    const uint32 lifo_fired = irq0_count + irq1_count;
    const uint32 lifo_viol  = TargetCortexM_SchMGetOrderViolations();

    /* B. Non-LIFO nesting (Enter A -> Enter B -> Exit A -> Exit B): stay masked until Exit B. */
    irq0_count = 0U;
    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    SchM_Exit_Det_DET_STATE();
    const uint32 abab_mid_pm   = TargetCortexM_ReadPrimask();
    const uint32 abab_mid_irq0 = irq0_count;
    SchM_Exit_Com_COM_STATE();
    const uint32 abab_end_pm   = TargetCortexM_ReadPrimask();
    const uint32 abab_end_irq0 = irq0_count;
    const uint32 abab_viol     = TargetCortexM_SchMGetOrderViolations();

    /* C. Interleaved SchM_Enter -> SuspendAllInterrupts -> SchM_Exit -> ResumeAllInterrupts. */
    irq0_count = 0U;
    irq1_count = 0U;
    SchM_Enter_CanIf_CANIF_STATE();
    SuspendAllInterrupts();
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    SchM_Exit_CanIf_CANIF_STATE();
    const uint32 inter_mid_pm  = TargetCortexM_ReadPrimask();
    const uint32 inter_mid_irq = irq0_count + irq1_count;
    ResumeAllInterrupts();
    const uint32 inter_end_pm  = TargetCortexM_ReadPrimask();
    const uint32 inter_end_irq = irq0_count + irq1_count;

    const boolean passed = (depth_3 == 3U) && (pm_d2 == 1U) && (irq_d2 == 0U) && (pm_d1 == 1U) && (irq_d1 == 0U) &&
        (pm_d0 == 0U) && (lifo_fired == 2U) && (lifo_viol == violations_initial) && (abab_mid_pm == 1U) &&
        (abab_mid_irq0 == 0U) && (abab_end_pm == 0U) && (abab_end_irq0 == 1U) &&
        (abab_viol == (violations_initial + 1U)) && (inter_mid_pm == 1U) && (inter_mid_irq == 0U) &&
        (inter_end_pm == 0U) && (inter_end_irq == 2U) && (TargetCortexM_SchMGetDepth() == 0U);

    CortexM_UartPuts("CHECK SCHM_REVERSE_NESTING ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" depth_peak=");
    CortexM_UartPutUint32(TargetCortexM_SchMGetPeakDepth());
    CortexM_UartPuts(" lifo_fired=");
    CortexM_UartPutUint32(lifo_fired);
    CortexM_UartPuts(" interleaved_masked=");
    CortexM_UartPutUint32(inter_mid_pm);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean
Probe_RunSchMCat1Cat2MutexCheck(void)
{
    irq0_count                    = 0U;
    irq1_count                    = 0U;
    irq0_observed_ipsr            = 0U;
    irq1_observed_ipsr            = 0U;
    shared_seq_a                  = 0U;
    shared_seq_b                  = 0U;
    shared_torn_reads             = 0U;
    cat1_preempted_cat2_inside_cs = 0U;
    cat1_preempted_cat2_after_cs  = 0U;

    /* Part A: Task holding SchM excludes both Cat1 (0x20) and Cat2 (0x60) until Exit. */
    irq_mode = PROBE_IRQ_MODE_MUTEX;
    SchM_Enter_Com_COM_STATE();
    shared_seq_a += 1U;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
    for (volatile uint32 delay = 0U; delay < 128U; ++delay)
    {
        /* Keep window open with seq_a != seq_b to expose any Cat1/Cat2 leak. */
    }
    const uint32 irqs_during_task_cs = irq0_count + irq1_count;
    shared_seq_b += 1U;
    SchM_Exit_Com_COM_STATE();
    const uint32 seq_after_part_a = shared_seq_b;

    /* Part B: Cat2 holding SchM excludes Cat1; Cat1 preempts Cat2 only after Cat2 Exit. */
    irq_mode = PROBE_IRQ_MODE_CAT2_NESTED_CAT1;
    CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);

    const boolean passed = (irqs_during_task_cs == 0U) && (seq_after_part_a == 3U) && (shared_torn_reads == 0U) &&
        (cat1_preempted_cat2_inside_cs == 0U) && (cat1_preempted_cat2_after_cs == 1U) && (shared_seq_a == 6U) &&
        (shared_seq_b == 6U) && (irq0_observed_ipsr == 16U) && (irq1_observed_ipsr == 17U) &&
        (TargetCortexM_SchMGetDepth() == 0U) && (TargetCortexM_ReadPrimask() == 0U);

    CortexM_UartPuts("CHECK SCHM_CAT1_CAT2_ISR_MUTEX ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" torn=");
    CortexM_UartPutUint32(shared_torn_reads);
    CortexM_UartPuts(" seq=");
    CortexM_UartPutUint32(shared_seq_b);
    CortexM_UartPuts(" cat1_ipsr=");
    CortexM_UartPutUint32(irq0_observed_ipsr);
    CortexM_UartPuts(" cat2_ipsr=");
    CortexM_UartPutUint32(irq1_observed_ipsr);
    CortexM_UartPuts("\n");
    return passed;
}

static boolean
Probe_RunBswSmokeCheck(void)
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
    const uint8   crc8   = Crc_CalculateCRC8(check_vector, 9U, 0xA5U, TRUE);
    const uint32  crc32  = Crc_CalculateCRC32(check_vector, 9U, 0xA5U, TRUE);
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

static boolean
Probe_RunStackBoundaryCheck(void)
{
    const CortexM_StackReportType msp    = CortexM_MeasureMspStack();
    const CortexM_StackReportType task_a = CortexM_MeasureStackBuffer(task_a_stack, PROBE_TASK_STACK_WORDS);
    const CortexM_StackReportType task_b = CortexM_MeasureStackBuffer(task_b_stack, PROBE_TASK_STACK_WORDS);

    const boolean passed = (msp.canary_intact == TRUE) && (task_a.canary_intact == TRUE) &&
        (task_b.canary_intact == TRUE) && (msp.used_bytes > 0U) && (msp.used_bytes < msp.total_bytes) &&
        (task_a.used_bytes > 0U) && (task_a.used_bytes < task_a.total_bytes) && (task_b.used_bytes > 0U) &&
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

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_SEC_CODE void
ShutdownHook(StatusType Error)
{
    shutdown_hook_called = TRUE;
    shutdown_hook_error  = Error;

    /* Deliberately re-enable interrupts inside ShutdownHook to verify that ShutdownOS
     * unconditionally re-masks PRIMASK=1 after ShutdownHook returns (SWS_Os_00425). */
    TargetCortexM_WritePrimask(0U);
}

OS_MEMMAP void
TargetCortexM_OnShutdownHaltIteration(uint32 iteration)
{
    if (iteration == 1U)
    {
        /* Iteration 1 inside the actual post-hook halt loop: verify PRIMASK=1, then pend
         * Cat1 IRQ0 and Cat2 IRQ1 and return directly into WFI to prove ARMv7-M B1.5.18
         * wakes WFI without dispatching any ISR and loops back to iteration 2. */
        shutdown_primask_iter1 = TargetCortexM_ReadPrimask();
        CortexM_NvicPendIrq(CORTEX_M_IRQ_PREEMPT);
        CortexM_NvicPendIrq(CORTEX_M_IRQ_DEFERRED);
        return;
    }

    const uint32  primask_iter2 = TargetCortexM_ReadPrimask();
    const uint32  halt_iters    = TargetCortexM_OsGetHaltIterations();
    const boolean halted        = TargetCortexM_OsIsShutdownHalted();
    const boolean passed = (shutdown_hook_called == TRUE) && (shutdown_hook_error == E_OS_STATE) && (halted == TRUE) &&
        (shutdown_primask_iter1 == 1U) && (primask_iter2 == 1U) && (halt_iters >= 2U) && (irq0_count == 0U) &&
        (irq1_count == 0U) && (CortexM_GetSysTickCount() == shutdown_systick_before) && (shutdown_returned == FALSE);

    Probe_RecordResult(passed);

    CortexM_UartPuts("CHECK OS_SHUTDOWN_HALT ");
    CortexM_UartPuts((passed == TRUE) ? "PASS" : "FAIL");
    CortexM_UartPuts(" primask=");
    CortexM_UartPutUint32(primask_iter2);
    CortexM_UartPuts(" halt_iters=");
    CortexM_UartPutUint32(halt_iters);
    CortexM_UartPuts(" irq0=");
    CortexM_UartPutUint32(irq0_count);
    CortexM_UartPuts(" irq1=");
    CortexM_UartPutUint32(irq1_count);
    CortexM_UartPuts(" reason=");
    CortexM_UartPutUint32((uint32)shutdown_hook_error);
    CortexM_UartPuts("\n");

    CortexM_UartPuts("PROBE_SUMMARY ");
    CortexM_UartPuts((probe_failed_total == 0U) ? "PASS" : "FAIL");
    CortexM_UartPuts(" passed=");
    CortexM_UartPutUint32(probe_passed_total);
    CortexM_UartPuts(" failed=");
    CortexM_UartPutUint32(probe_failed_total);
    CortexM_UartPuts("\n");

    CortexM_SemihostingExit((probe_failed_total == 0U) ? 0U : 1U);
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

static void
Probe_TaskA(void)
{
    probe_passed_total = 0U;
    probe_failed_total = 0U;

    Probe_RecordResult(Probe_RunSysTickAndPendSvCheck());
    Probe_RecordResult(Probe_RunNvicAndBasepriPreemptionCheck());
    Probe_RecordResult(Probe_RunSchMPrimaskPreserveCheck());
    Probe_RecordResult(Probe_RunSchMReverseNestingCheck());
    Probe_RecordResult(Probe_RunSchMCat1Cat2MutexCheck());
    Probe_RecordResult(Probe_RunBswSmokeCheck());
    Probe_RecordResult(Probe_RunStackBoundaryCheck());

    /* Terminal check (OS_SHUTDOWN_HALT): ShutdownOS must invoke ShutdownHook(E_OS_STATE),
     * re-disable all interrupts (PRIMASK=1), enter the endless halt loop, and NEVER return. */
    irq_mode                = PROBE_IRQ_MODE_BASIC;
    irq0_count              = 0U;
    irq1_count              = 0U;
    shutdown_systick_before = CortexM_GetSysTickCount();
    ShutdownOS(E_OS_STATE);

    /* Unreachable poison path if ShutdownOS ever returned to caller. */
    shutdown_returned = TRUE;
    CortexM_UartPuts("PROBE_FAULT SHUTDOWN_RETURNED\n");
    CortexM_SemihostingExit(1U);
}

static void
Probe_TaskB(void)
{
    for (;;)
    {
        task_b_runs += 1U;
        if ((CortexM_ReadControl() & 0x02U) != 0U)
        {
            task_b_on_psp = TRUE;
        }
        for (volatile uint32 delay = 0U; delay < 4000U; ++delay)
        {
            /* Exercise stack and wait for SysTick-driven PendSV switch back to Task A. */
        }
    }
}

void
Probe_Main(void)
{
    TargetCortexM_SchMInit();
    TargetCortexM_OsInit();

    CortexM_UartPuts("PROBE_BEGIN target=cortex-m machine=mps2-an386\n");

    CortexM_SetIrqCallbacks(Probe_OnIrq0, Probe_OnIrq1);
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_PREEMPT, CORTEX_M_PRIO_ISR2_HIGH);
    CortexM_NvicConfigureIrq(CORTEX_M_IRQ_DEFERRED, CORTEX_M_PRIO_ISR2_DEFERRED);

    CortexM_SchedulerRegisterTask(0U, task_a_stack, PROBE_TASK_STACK_WORDS, Probe_TaskA);
    CortexM_SchedulerRegisterTask(1U, task_b_stack, PROBE_TASK_STACK_WORDS, Probe_TaskB);

    CortexM_SysTickConfigure(PROBE_SYSTICK_RELOAD);
    CortexM_SchedulerStart();
}
