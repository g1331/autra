#include <setjmp.h>

#include "unity.h"

#include "Os_Types.h"
#include "Target_CortexM_Irq.h"
#include "Target_CortexM_Os.h"
#include "Target_CortexM_SchM.h"
#include "Target_CortexM_SchM_Areas.h"

/* Direct AUTOSAR OS wrapper declarations provided by Target_CortexM_Os.c. */
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void DisableAllInterrupts(void);
OS_MEMMAP void EnableAllInterrupts(void);
OS_MEMMAP void SuspendAllInterrupts(void);
OS_MEMMAP void ResumeAllInterrupts(void);
OS_MEMMAP void SuspendOSInterrupts(void);
OS_MEMMAP void ResumeOSInterrupts(void);
OS_MEMMAP void ShutdownOS(StatusType Error);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

static uint32     mock_primask            = 0u;
static uint32     mock_basepri            = 0u;
static uint32     mock_quiesce_calls      = 0u;
static uint32     mock_wfi_calls          = 0u;
static uint32     mock_halt_hook_calls    = 0u;
static uint32     mock_halt_primask_iter1 = 0u;
static uint32     mock_halt_primask_iter2 = 0u;
static uint32     mock_shutdown_hook_hits = 0u;
static StatusType mock_shutdown_error     = E_OK;
static boolean    mock_hook_reenables_irq = FALSE;
static boolean    mock_hook_recurses      = FALSE;
static jmp_buf    mock_halt_escape;

uint32
TargetCortexM_ReadPrimask(void)
{
    return mock_primask;
}

void
TargetCortexM_DisableIrq(void)
{
    mock_primask = 1u;
}

void
TargetCortexM_WritePrimask(uint32 primask)
{
    mock_primask = primask;
}

uint32
TargetCortexM_ReadBasepri(void)
{
    return mock_basepri;
}

void
TargetCortexM_WriteBasepri(uint32 basepri)
{
    mock_basepri = basepri;
}

void
TargetCortexM_QuiesceSysTickAndPendSv(void)
{
    mock_quiesce_calls += 1u;
}

void
TargetCortexM_WaitForInterrupt(void)
{
    mock_wfi_calls += 1u;
}

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_SEC_CODE void
ShutdownHook(StatusType Error)
{
    mock_shutdown_hook_hits += 1u;
    mock_shutdown_error      = Error;
    if (mock_hook_reenables_irq == TRUE)
    {
        TargetCortexM_WritePrimask(0u);
    }
    if (mock_hook_recurses == TRUE)
    {
        ShutdownOS(E_OS_ACCESS);
    }
}

OS_MEMMAP void
TargetCortexM_OnShutdownHaltIteration(uint32 iteration)
{
    mock_halt_hook_calls += 1u;
    if (iteration == 1u)
    {
        mock_halt_primask_iter1 = mock_primask;
        return;
    }
    mock_halt_primask_iter2 = mock_primask;
    longjmp(mock_halt_escape, 1);
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

void
setUp(void)
{
    mock_primask            = 0u;
    mock_basepri            = 0u;
    mock_quiesce_calls      = 0u;
    mock_wfi_calls          = 0u;
    mock_halt_hook_calls    = 0u;
    mock_halt_primask_iter1 = 0u;
    mock_halt_primask_iter2 = 0u;
    mock_shutdown_hook_hits = 0u;
    mock_shutdown_error     = E_OK;
    mock_hook_reenables_irq = FALSE;
    mock_hook_recurses      = FALSE;
    TargetCortexM_SchMInit();
    TargetCortexM_OsInit();
}

void
tearDown(void)
{
}

static void
test_outer_primask_preserved_across_nested_schm(void)
{
    TargetCortexM_DisableIrq();
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);

    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);

    SchM_Exit_Com_COM_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);

    SchM_Exit_Det_DET_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
}

static void
test_reverse_and_out_of_order_and_interleaved_nesting(void)
{
    /* 1. Strict LIFO reverse-order nesting (SWS_Rte_07252). */
    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    SchM_Enter_CanIf_CANIF_STATE();
    TEST_ASSERT_EQUAL_UINT32(3u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);

    SchM_Exit_CanIf_CANIF_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    SchM_Exit_Com_COM_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    SchM_Exit_Det_DET_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetOrderViolations());

    /* 2. Out-of-order release (Enter A -> Enter B -> Exit A -> Exit B) keeps interrupts masked. */
    SchM_Enter_Det_DET_STATE();
    SchM_Enter_Com_COM_STATE();
    SchM_Exit_Det_DET_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetOrderViolations());
    SchM_Exit_Com_COM_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);

    /* 3. Interleaved SchM_Enter -> SuspendAllInterrupts -> SchM_Exit -> ResumeAllInterrupts. */
    SchM_Enter_CanIf_CANIF_STATE();
    SuspendAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_SchMGetDepth());
    SchM_Exit_CanIf_CANIF_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    ResumeAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);

    /* 4. Reverse interleaving SuspendAllInterrupts -> SchM_Enter -> ResumeAllInterrupts -> SchM_Exit. */
    SuspendAllInterrupts();
    SchM_Enter_CanIf_CANIF_STATE();
    ResumeAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    SchM_Exit_CanIf_CANIF_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);
}

static void
test_underflow_spurious_exit_and_overflow_failsafe(void)
{
    /* Unmatched exit under PRIMASK=1 must not underflow or unmask. */
    TargetCortexM_DisableIrq();
    SchM_Exit_Det_DET_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetUnmatchedExits());

    /* Unmatched exit under PRIMASK=0 leaves PRIMASK=0. */
    TargetCortexM_WritePrimask(0u);
    SchM_Exit_Com_COM_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_SchMGetUnmatchedExits());

    /* Spurious exit of unheld area while holding another lock keeps lock held & masked. */
    SchM_Enter_Det_DET_STATE();
    SchM_Exit_CanIf_CANIF_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    TEST_ASSERT_EQUAL_UINT32(3u, TargetCortexM_SchMGetUnmatchedExits());
    SchM_Exit_Det_DET_STATE();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);

    /* Overflow past TARGET_CORTEXM_SCHM_MAX_DEPTH latches fail-safe and never unmasks. */
    for (uint32 idx = 0u; idx < (TARGET_CORTEXM_SCHM_MAX_DEPTH + 2u); ++idx)
    {
        SchM_Enter_Det_DET_STATE();
    }
    TEST_ASSERT_TRUE(TargetCortexM_SchMIsOverflowLatched());
    TEST_ASSERT_EQUAL_UINT32(TARGET_CORTEXM_SCHM_MAX_DEPTH, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_SchMGetOverflowCount());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);

    for (uint32 idx = 0u; idx < (TARGET_CORTEXM_SCHM_MAX_DEPTH + 2u); ++idx)
    {
        SchM_Exit_Det_DET_STATE();
    }
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
}

static void
test_disable_all_non_nesting_and_suspend_os_preserves_stricter_basepri(void)
{
    /* Unmatched EnableAllInterrupts preserves PRIMASK=0 and PRIMASK=1. */
    EnableAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);
    TargetCortexM_DisableIrq();
    EnableAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    TargetCortexM_WritePrimask(0u);

    /* Non-nesting DisableAllInterrupts: two calls + nested SchM + single EnableAll restores PRIMASK=0. */
    DisableAllInterrupts();
    DisableAllInterrupts();
    SchM_Enter_Can_CAN_STATE();
    SchM_Exit_Can_CAN_STATE();
    TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
    EnableAllInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);

    /* SuspendOSInterrupts sets default 0x40 when BASEPRI=0 and nests cleanly. */
    SuspendOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(TARGET_CORTEXM_OS_CAT2_BASEPRI, mock_basepri);
    SuspendOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_OsGetCat2SuspendDepth());
    ResumeOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(TARGET_CORTEXM_OS_CAT2_BASEPRI, mock_basepri);
    ResumeOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_basepri);
    ResumeOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0u, mock_basepri);

    /* Stricter nonzero BASEPRI (0x20 < 0x40) must NOT be lowered. */
    mock_basepri = 0x20u;
    SuspendOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0x20u, mock_basepri);
    ResumeOSInterrupts();
    TEST_ASSERT_EQUAL_UINT32(0x20u, mock_basepri);
}

static void
test_all_34_schm_exclusive_area_pairs_link_and_balance(void)
{
    typedef void (*SchM_FnType)(void);
    static const struct
    {
        SchM_FnType enter;
        SchM_FnType exit;
    } areas[TARGET_CORTEXM_AREA_COUNT] = {
        {SchM_Enter_Adc_ADC_STATE,         SchM_Exit_Adc_ADC_STATE        },
        {SchM_Enter_BswM_BSWM_STATE,       SchM_Exit_BswM_BSWM_STATE      },
        {SchM_Enter_Can_CAN_STATE,         SchM_Exit_Can_CAN_STATE        },
        {SchM_Enter_CanIf_CANIF_STATE,     SchM_Exit_CanIf_CANIF_STATE    },
        {SchM_Enter_CanNm_CANNM_STATE,     SchM_Exit_CanNm_CANNM_STATE    },
        {SchM_Enter_CanSM_CANSM_STATE,     SchM_Exit_CanSM_CANSM_STATE    },
        {SchM_Enter_CanTp_CANTP_STATE,     SchM_Exit_CanTp_CANTP_STATE    },
        {SchM_Enter_CanTrcv_CANTRCV_STATE, SchM_Exit_CanTrcv_CANTRCV_STATE},
        {SchM_Enter_Com_COM_STATE,         SchM_Exit_Com_COM_STATE        },
        {SchM_Enter_ComM_COMM_STATE,       SchM_Exit_ComM_COMM_STATE      },
        {SchM_Enter_Dcm_DCM_STATE,         SchM_Exit_Dcm_DCM_STATE        },
        {SchM_Enter_Dem_DEM_STATE,         SchM_Exit_Dem_DEM_STATE        },
        {SchM_Enter_Det_DET_STATE,         SchM_Exit_Det_DET_STATE        },
        {SchM_Enter_Dio_DIO_STATE,         SchM_Exit_Dio_DIO_STATE        },
        {SchM_Enter_EcuM_ECUM_STATE,       SchM_Exit_EcuM_ECUM_STATE      },
        {SchM_Enter_Fee_FEE_STATE,         SchM_Exit_Fee_FEE_STATE        },
        {SchM_Enter_FiM_FIM_STATE,         SchM_Exit_FiM_FIM_STATE        },
        {SchM_Enter_Fls_FLS_STATE,         SchM_Exit_Fls_FLS_STATE        },
        {SchM_Enter_Gpt_GPT_STATE,         SchM_Exit_Gpt_GPT_STATE        },
        {SchM_Enter_IoHwAb_IOHWAB_STATE,   SchM_Exit_IoHwAb_IOHWAB_STATE  },
        {SchM_Enter_Lin_LIN_STATE,         SchM_Exit_Lin_LIN_STATE        },
        {SchM_Enter_LinIf_LINIF_STATE,     SchM_Exit_LinIf_LINIF_STATE    },
        {SchM_Enter_LinSM_LINSM_STATE,     SchM_Exit_LinSM_LINSM_STATE    },
        {SchM_Enter_LinTrcv_LINTRCV_STATE, SchM_Exit_LinTrcv_LINTRCV_STATE},
        {SchM_Enter_LSduR_LSDUR_STATE,     SchM_Exit_LSduR_LSDUR_STATE    },
        {SchM_Enter_MemAcc_MEMACC_STATE,   SchM_Exit_MemAcc_MEMACC_STATE  },
        {SchM_Enter_Nm_NM_STATE,           SchM_Exit_Nm_NM_STATE          },
        {SchM_Enter_NvM_NVM_STATE,         SchM_Exit_NvM_NVM_STATE        },
        {SchM_Enter_OsekNm_OSEKNM_STATE,   SchM_Exit_OsekNm_OSEKNM_STATE  },
        {SchM_Enter_PduR_PDUR_STATE,       SchM_Exit_PduR_PDUR_STATE      },
        {SchM_Enter_Pwm_PWM_STATE,         SchM_Exit_Pwm_PWM_STATE        },
        {SchM_Enter_Wdg_WDG_STATE,         SchM_Exit_Wdg_WDG_STATE        },
        {SchM_Enter_WdgM_WDGM_STATE,       SchM_Exit_WdgM_WDGM_STATE      },
        {SchM_Enter_Xcp_XCP_STATE,         SchM_Exit_Xcp_XCP_STATE        },
    };

    for (uint32 idx = 0u; idx < TARGET_CORTEXM_AREA_COUNT; ++idx)
    {
        areas[idx].enter();
        TEST_ASSERT_EQUAL_UINT32(1u, TargetCortexM_SchMGetDepth());
        TEST_ASSERT_EQUAL_UINT32(1u, mock_primask);
        areas[idx].exit();
        TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetDepth());
        TEST_ASSERT_EQUAL_UINT32(0u, mock_primask);
    }
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetOrderViolations());
    TEST_ASSERT_EQUAL_UINT32(0u, TargetCortexM_SchMGetUnmatchedExits());
}

static void
test_shutdown_os_remasks_after_hook_and_enters_endless_halt_loop(void)
{
    mock_hook_reenables_irq = TRUE;

    if (setjmp(mock_halt_escape) == 0)
    {
        ShutdownOS(E_OS_STATE);
        TEST_FAIL_MESSAGE("ShutdownOS must never return");
    }

    TEST_ASSERT_EQUAL_UINT32(1u, mock_shutdown_hook_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OS_STATE, mock_shutdown_error);
    TEST_ASSERT_TRUE(TargetCortexM_OsIsShutdownHalted());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_halt_primask_iter1);
    TEST_ASSERT_EQUAL_UINT32(1u, mock_halt_primask_iter2);
    TEST_ASSERT_EQUAL_UINT32(2u, TargetCortexM_OsGetHaltIterations());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_wfi_calls);
    TEST_ASSERT_EQUAL_UINT32(2u, mock_quiesce_calls);
}

static void
test_shutdown_os_guards_against_recursive_hook_call(void)
{
    mock_hook_reenables_irq = TRUE;
    mock_hook_recurses      = TRUE;

    if (setjmp(mock_halt_escape) == 0)
    {
        Os_Implementation_ShutdownOS(E_OS_VALUE);
        TEST_FAIL_MESSAGE("Os_Implementation_ShutdownOS must never return");
    }

    TEST_ASSERT_EQUAL_UINT32(1u, mock_shutdown_hook_hits);
    TEST_ASSERT_EQUAL_UINT8(E_OS_VALUE, mock_shutdown_error);
    TEST_ASSERT_TRUE(TargetCortexM_OsIsShutdownHalted());
    TEST_ASSERT_EQUAL_UINT32(1u, mock_halt_primask_iter1);
    TEST_ASSERT_EQUAL_UINT32(1u, mock_halt_primask_iter2);
}

int
main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_outer_primask_preserved_across_nested_schm);
    RUN_TEST(test_reverse_and_out_of_order_and_interleaved_nesting);
    RUN_TEST(test_underflow_spurious_exit_and_overflow_failsafe);
    RUN_TEST(test_disable_all_non_nesting_and_suspend_os_preserves_stricter_basepri);
    RUN_TEST(test_all_34_schm_exclusive_area_pairs_link_and_balance);
    RUN_TEST(test_shutdown_os_remasks_after_hook_and_enters_endless_halt_loop);
    RUN_TEST(test_shutdown_os_guards_against_recursive_hook_call);
    return UNITY_END();
}
