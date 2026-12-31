/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemAcc.c
 *  @module    MemAcc  (BSW / Memory)
 *  @brief     Memory Access (MemAcc) address-area translation, arbitration and
 *             driver dispatch. MEMACC_STATE protects job admission and
 *             per-area state; lower driver calls and upper job-end
 *             notifications always execute outside MEMACC_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemAcc.h"
#include "MemAcc_Cfg.h"
#include "Det.h"
#include "Fls.h"
#include "SchM_MemAcc.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.c -> MemAcc.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.c -> MemAcc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FLS_AR_RELEASE_MAJOR_VERSION) || !defined(FLS_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.c -> Fls.h: missing AUTOSAR release"
#elif (FLS_AR_RELEASE_MAJOR_VERSION != 4U) || (FLS_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.c -> Fls.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.c -> SchM_MemAcc.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.c -> SchM_MemAcc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define MEMACC_INSTANCE_ID           0u
#define MEMACC_API_INIT              0x01u
#define MEMACC_API_CANCEL            0x04u
#define MEMACC_API_GET_JOB_RESULT    0x05u
#define MEMACC_API_GET_MEMORY_INFO   0x06u
#define MEMACC_API_GET_PROCESSED_LEN 0x07u
#define MEMACC_API_GET_JOB_INFO      0x08u
#define MEMACC_API_READ              0x09u
#define MEMACC_API_WRITE             0x0Au
#define MEMACC_API_ERASE             0x0Bu
#define MEMACC_API_COMPARE           0x0Cu
#define MEMACC_API_BLANK_CHECK       0x0Du
#define MEMACC_API_HW_SPECIFIC       0x0Eu
#define MEMACC_API_GET_JOB_STATUS    0x10u
#define MEMACC_API_REQUEST_LOCK      0x11u
#define MEMACC_API_RELEASE_LOCK      0x12u
#define MEMACC_API_DEINIT            0x13u
#define MEMACC_API_ACTIVATE_MEM      0x14u
#define MEMACC_API_DEACTIVATE_MEM    0x15u
#define MEMACC_NO_AREA               0xFFFFu

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    MemAcc_JobType                         job_type;         /**< Active or last job classification. */
    MemAcc_JobStatusType                   status;           /**< IDLE or PENDING for this address area. */
    MemAcc_JobResultType                   result;           /**< Consolidated result of the last completed job. */
    MemAcc_AddressType                     logical;          /**< Logical start address of the queued job. */
    MemAcc_AddressType                     physical;         /**< Translated physical address in lower driver. */
    MemAcc_LengthType                      length;           /**< Total requested byte length. */
    MemAcc_LengthType                      processed;        /**< Completed bytes for GetProcessedLength. */
    uint16                                 sub_index;        /**< Matched sub-address area index. */
    uint8                                  retries_left;     /**< Remaining retry attempts for erase/write. */
    MemAcc_DataType                       *read_ptr;         /**< Borrowed read/hw destination buffer. */
    const MemAcc_DataType                 *write_ptr;        /**< Borrowed write/compare source buffer. */
    MemAcc_MemHwServiceIdType              hw_service;       /**< Active hardware-specific service ID. */
    MemAcc_LengthType                     *hw_length_ptr;    /**< Borrowed length pointer for HwSpecificService. */
    boolean                                cancel_requested; /**< TRUE when cancel was requested for this area. */
    boolean                                locked;           /**< TRUE when an application lock is currently held. */
    MemAcc_AddressType                     lock_start;       /**< Logical start of active or pending lock range. */
    MemAcc_LengthType                      lock_length;      /**< Byte length of active or pending lock range. */
    MemAcc_ApplicationLockNotificationType lock_cb;          /**< Callback notified on lock grant. */
} MemAcc_AreaStateType;

typedef struct
{
    boolean                                valid;
    uint16                                 area_index;
    const MemAcc_AddressAreaConfigType    *area_cfg;
    const MemAcc_SubAddressAreaConfigType *sub_cfg;
    MemAcc_AreaStateType                   snapshot;
    boolean                                already_issued;
} MemAcc_DispatchType;

typedef struct
{
    uint8                                    error;
    uint16                                   found_idx;
    boolean                                  cancel_fls;
    const MemAcc_MemDriverType              *cancel_drv;
    uint32                                   cancel_inst;
    MemAcc_AddressAreaJobEndNotificationType notify_cb;
} MemAcc_CancelPlanType;

typedef struct
{
    MemAcc_AddressAreaJobEndNotificationType end_cb;
    MemAcc_AddressAreaIdType                 area_id;
    MemAcc_ApplicationLockNotificationType   lock_cb;
} MemAcc_FinishOutType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "MemAcc_MemMap.h"
static const MemAcc_ConfigType *memacc_config MEMACC_SEC_VAR_CLEARED; /**< NULL_PTR when uninit. */
static MemAcc_AreaStateType     memacc_areas[MEMACC_MAX_ADDRESS_AREAS] MEMACC_SEC_VAR_CLEARED; /**< Per-area state under
                                                                                              MEMACC_STATE. */
static uint16  memacc_active_area MEMACC_SEC_VAR_CLEARED; /**< Area index owning lower HW, or MEMACC_NO_AREA. */
static boolean memacc_hw_issued MEMACC_SEC_VAR_CLEARED;   /**< Lower driver currently executing a job. */
static boolean memacc_running MEMACC_SEC_VAR_CLEARED;     /**< Reentrancy guard for MainFunction. */
#define MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "MemAcc_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.c -> MemAcc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.c -> MemAcc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (MEMACC_DEV_ERROR_DETECT == STD_ON)
#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"
static MEMACC_SEC_CODE void
memacc_report_det(uint8 api_id, uint8 error_id)
{
    (void)Det_ReportError(MEMACC_MODULE_ID, MEMACC_INSTANCE_ID, api_id, error_id);
}
#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"
#else
#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"
static MEMACC_SEC_CODE void
memacc_report_det(uint8 api_id, uint8 error_id)
{
    (void)api_id;
    (void)error_id;
}
#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"
#endif

#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"

static MEMACC_SEC_CODE boolean
memacc_valid_sub_area(const MemAcc_SubAddressAreaConfigType *sub)
{
    return (sub->length != 0u) && (sub->sector_size != 0u) && (sub->write_page_size != 0u) &&
        (sub->read_page_size != 0u) && ((sub->length % sub->sector_size) == 0u) &&
        ((sub->sector_size % sub->write_page_size) == 0u) && (sub->logical_start <= (0xFFFFFFFFu - sub->length)) &&
        (sub->physical_start <= (0xFFFFFFFFu - sub->length)) &&
        ((sub->use_fls_backend == TRUE) || (sub->driver != NULL_PTR));
}

static MEMACC_SEC_CODE boolean
memacc_valid_config(const MemAcc_ConfigType *cfg)
{
    boolean valid = (cfg != NULL_PTR) && (cfg->areas != NULL_PTR) && (cfg->area_count != 0u) &&
        (cfg->area_count <= MEMACC_MAX_ADDRESS_AREAS);
    for (uint16 i = 0u; valid && (i < cfg->area_count); ++i)
    {
        const MemAcc_AddressAreaConfigType *area = &cfg->areas[i];
        valid                                    = (area->sub_areas != NULL_PTR) && (area->sub_area_count != 0u);
        for (uint16 s = 0u; valid && (s < area->sub_area_count); ++s)
        {
            valid = memacc_valid_sub_area(&area->sub_areas[s]);
        }
    }
    return valid;
}

static MEMACC_SEC_CODE uint16
memacc_find_area(MemAcc_AddressAreaIdType area_id)
{
    uint16 index = MEMACC_NO_AREA;
    if (memacc_config != NULL_PTR)
    {
        for (uint16 i = 0u; (i < memacc_config->area_count) && (i < MEMACC_MAX_ADDRESS_AREAS); ++i)
        {
            if (memacc_config->areas[i].area_id == area_id)
            {
                index = i;
                break;
            }
        }
    }
    return index;
}

static MEMACC_SEC_CODE uint16
memacc_find_sub_area(
    const MemAcc_AddressAreaConfigType *area,
    MemAcc_AddressType                  logical_addr,
    MemAcc_LengthType                   length)
{
    uint16 found = MEMACC_NO_AREA;
    for (uint16 s = 0u; s < area->sub_area_count; ++s)
    {
        const MemAcc_SubAddressAreaConfigType *sub = &area->sub_areas[s];
        if (logical_addr >= sub->logical_start)
        {
            const MemAcc_LengthType offset = logical_addr - sub->logical_start;
            if ((offset < sub->length) && (length <= (sub->length - offset)))
            {
                found = s;
                break;
            }
        }
    }
    return found;
}

static MEMACC_SEC_CODE boolean
memacc_alignment_ok(
    MemAcc_JobType                         job_type,
    const MemAcc_SubAddressAreaConfigType *sub,
    MemAcc_AddressType                     logical_addr,
    MemAcc_LengthType                      length)
{
    uint32 align = sub->read_page_size;
    if (job_type == MEMACC_ERASE_JOB)
    {
        align = sub->sector_size;
    }
    else if (job_type == MEMACC_WRITE_JOB)
    {
        align = sub->write_page_size;
    }
    else
    {
        /* Read, compare and blank check align to read_page_size. */
    }
    const MemAcc_LengthType offset = logical_addr - sub->logical_start;
    return ((offset % align) == 0u) && ((length % align) == 0u);
}

static MEMACC_SEC_CODE Std_ReturnType
memacc_enqueue(
    uint8                    api_id,
    MemAcc_AddressAreaIdType area_id,
    MemAcc_JobType           job_type,
    MemAcc_AddressType       logical_addr,
    MemAcc_LengthType        length,
    MemAcc_DataType         *read_ptr,
    const MemAcc_DataType   *write_ptr)
{
    Std_ReturnType accepted = E_NOT_OK;
    uint8          error    = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(area_id);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else if (
            ((job_type == MEMACC_READ_JOB) && (read_ptr == NULL_PTR)) ||
            (((job_type == MEMACC_WRITE_JOB) || (job_type == MEMACC_COMPARE_JOB)) && (write_ptr == NULL_PTR)))
        {
            error = MEMACC_E_PARAM_POINTER;
        }
        else if ((memacc_areas[idx].status == MEMACC_JOB_PENDING) || memacc_areas[idx].locked)
        {
            error = MEMACC_E_BUSY;
        }
        else
        {
            const MemAcc_AddressAreaConfigType *area = &memacc_config->areas[idx];
            const uint16 sub_idx = (length == 0u) ? MEMACC_NO_AREA : memacc_find_sub_area(area, logical_addr, length);
            if ((sub_idx == MEMACC_NO_AREA) ||
                !memacc_alignment_ok(job_type, &area->sub_areas[sub_idx], logical_addr, length))
            {
                error = MEMACC_E_PARAM_ADDRESS_LENGTH;
            }
            else
            {
                const MemAcc_SubAddressAreaConfigType *sub = &area->sub_areas[sub_idx];
                MemAcc_AreaStateType                  *st  = &memacc_areas[idx];
                st->job_type                               = job_type;
                st->status                                 = MEMACC_JOB_PENDING;
                st->logical                                = logical_addr;
                st->physical                               = sub->physical_start + (logical_addr - sub->logical_start);
                st->length                                 = length;
                st->processed                              = 0u;
                st->sub_index                              = sub_idx;
                st->retries_left                           = (job_type == MEMACC_ERASE_JOB)
                    ? sub->erase_retries
                    : ((job_type == MEMACC_WRITE_JOB) ? sub->write_retries : 0u);
                st->read_ptr                               = read_ptr;
                st->write_ptr                              = write_ptr;
                st->cancel_requested                       = FALSE;
                accepted                                   = E_OK;
            }
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(api_id, error);
    }
    return accepted;
}

static MEMACC_SEC_CODE MemAcc_JobResultType
memacc_map_fls_result(MemIf_JobResultType fls_res)
{
    MemAcc_JobResultType mapped = MEMACC_FAILED;
    switch (fls_res)
    {
        case MEMIF_JOB_OK:
            mapped = MEMACC_OK;
            break;
        case MEMIF_BLOCK_INCONSISTENT:
            mapped = MEMACC_INCONSISTENT;
            break;
        case MEMIF_JOB_CANCELED:
            mapped = MEMACC_CANCELED;
            break;
        default:
            mapped = MEMACC_FAILED;
            break;
    }
    return mapped;
}

static MEMACC_SEC_CODE MemAcc_JobResultType
memacc_map_mem_result(MemAcc_MemJobResultType mem_res)
{
    MemAcc_JobResultType mapped = MEMACC_FAILED;
    switch (mem_res)
    {
        case MEM_JOB_OK:
            mapped = MEMACC_OK;
            break;
        case MEM_INCONSISTENT:
            mapped = MEMACC_INCONSISTENT;
            break;
        case MEM_ECC_UNCORRECTED:
            mapped = MEMACC_ECC_UNCORRECTED;
            break;
        case MEM_ECC_CORRECTED:
            mapped = MEMACC_ECC_CORRECTED;
            break;
        default:
            mapped = MEMACC_FAILED;
            break;
    }
    return mapped;
}

static MEMACC_SEC_CODE Std_ReturnType
memacc_issue_fls(const MemAcc_AreaStateType *st)
{
    Std_ReturnType rc = E_NOT_OK;
    switch (st->job_type)
    {
        case MEMACC_READ_JOB:
            rc = Fls_Read(st->physical, st->read_ptr, st->length);
            break;
        case MEMACC_WRITE_JOB:
            rc = Fls_Write(st->physical, st->write_ptr, st->length);
            break;
        case MEMACC_ERASE_JOB:
            rc = Fls_Erase(st->physical, st->length);
            break;
        case MEMACC_COMPARE_JOB:
            rc = Fls_Compare(st->physical, st->write_ptr, st->length);
            break;
        case MEMACC_BLANKCHECK_JOB:
            rc = Fls_BlankCheck(st->physical, st->length);
            break;
        default:
            rc = E_NOT_OK;
            break;
    }
    return rc;
}

static MEMACC_SEC_CODE Std_ReturnType
memacc_issue_driver(const MemAcc_SubAddressAreaConfigType *sub, const MemAcc_AreaStateType *st)
{
    const MemAcc_MemDriverType *drv = sub->driver;
    Std_ReturnType              rc  = E_NOT_OK;
    if (drv != NULL_PTR)
    {
        switch (st->job_type)
        {
            case MEMACC_READ_JOB:
                if (drv->read != NULL_PTR)
                {
                    rc = drv->read(sub->mem_instance_id, st->physical, st->read_ptr, st->length);
                }
                break;
            case MEMACC_WRITE_JOB:
                if (drv->write != NULL_PTR)
                {
                    rc = drv->write(sub->mem_instance_id, st->physical, st->write_ptr, st->length);
                }
                break;
            case MEMACC_ERASE_JOB:
                if (drv->erase != NULL_PTR)
                {
                    rc = drv->erase(sub->mem_instance_id, st->physical, st->length);
                }
                break;
            case MEMACC_BLANKCHECK_JOB:
                if (drv->blank_check != NULL_PTR)
                {
                    rc = drv->blank_check(sub->mem_instance_id, st->physical, st->length);
                }
                break;
            case MEMACC_MEMHWSPECIFIC_JOB:
                if (drv->hw_specific != NULL_PTR)
                {
                    rc = drv->hw_specific(sub->mem_instance_id, st->hw_service, st->read_ptr, st->hw_length_ptr);
                }
                break;
            default:
                rc = E_NOT_OK;
                break;
        }
    }
    return rc;
}

static MEMACC_SEC_CODE boolean
memacc_poll_lower(const MemAcc_SubAddressAreaConfigType *sub, MemAcc_JobResultType *out_result)
{
    boolean settled = FALSE;
    if (sub->use_fls_backend == TRUE)
    {
        const MemIf_StatusType fls_st = Fls_GetStatus();
        if (fls_st == MEMIF_IDLE)
        {
            *out_result = memacc_map_fls_result(Fls_GetJobResult());
            settled     = TRUE;
        }
        else if (fls_st == MEMIF_UNINIT)
        {
            *out_result = MEMACC_FAILED;
            settled     = TRUE;
        }
        else
        {
            /* Fls is still busy. */
        }
    }
    else if ((sub->driver != NULL_PTR) && (sub->driver->get_job_result != NULL_PTR))
    {
        if (sub->driver->main_function != NULL_PTR)
        {
            sub->driver->main_function();
        }
        const MemAcc_MemJobResultType res = sub->driver->get_job_result(sub->mem_instance_id);
        if (res != MEM_JOB_PENDING)
        {
            *out_result = memacc_map_mem_result(res);
            settled     = TRUE;
        }
    }
    else
    {
        *out_result = MEMACC_FAILED;
        settled     = TRUE;
    }
    return settled;
}

static MEMACC_SEC_CODE uint16
memacc_select_pending_area(void)
{
    uint16 best      = MEMACC_NO_AREA;
    uint16 best_prio = 0u;
    for (uint16 i = 0u; (i < memacc_config->area_count) && (i < MEMACC_MAX_ADDRESS_AREAS); ++i)
    {
        if (memacc_areas[i].status == MEMACC_JOB_PENDING)
        {
            const uint16 prio = memacc_config->areas[i].priority;
            if ((best == MEMACC_NO_AREA) || (prio > best_prio))
            {
                best      = i;
                best_prio = prio;
            }
        }
    }
    return best;
}

static MEMACC_SEC_CODE void
memacc_reset_dispatch(MemAcc_DispatchType *disp)
{
    const MemAcc_AreaStateType empty_state = {
        MEMACC_NO_JOB,
        MEMACC_JOB_IDLE,
        MEMACC_OK,
        0u,
        0u,
        0u,
        0u,
        0u,
        0u,
        NULL_PTR,
        NULL_PTR,
        0u,
        NULL_PTR,
        FALSE,
        FALSE,
        0u,
        0u,
        NULL_PTR};
    disp->valid          = FALSE;
    disp->area_index     = MEMACC_NO_AREA;
    disp->area_cfg       = NULL_PTR;
    disp->sub_cfg        = NULL_PTR;
    disp->snapshot       = empty_state;
    disp->already_issued = FALSE;
}

static MEMACC_SEC_CODE void
memacc_claim_dispatch(MemAcc_DispatchType *disp)
{
    memacc_reset_dispatch(disp);
    SchM_Enter_MemAcc_MEMACC_STATE();
    if ((memacc_config != NULL_PTR) && !memacc_running)
    {
        uint16 idx = memacc_active_area;
        if (idx == MEMACC_NO_AREA)
        {
            idx = memacc_select_pending_area();
            if (idx != MEMACC_NO_AREA)
            {
                memacc_active_area = idx;
                memacc_hw_issued   = FALSE;
            }
        }
        if (idx != MEMACC_NO_AREA)
        {
            memacc_running       = TRUE;
            disp->valid          = TRUE;
            disp->area_index     = idx;
            disp->area_cfg       = &memacc_config->areas[idx];
            disp->sub_cfg        = &disp->area_cfg->sub_areas[memacc_areas[idx].sub_index];
            disp->snapshot       = memacc_areas[idx];
            disp->already_issued = memacc_hw_issued;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
}

static MEMACC_SEC_CODE void
memacc_finish_area(
    uint16                idx,
    MemAcc_JobResultType  outcome,
    MemAcc_LengthType     done_len,
    boolean               grant_lock,
    MemAcc_FinishOutType *out)
{
    out->end_cb  = NULL_PTR;
    out->lock_cb = NULL_PTR;
    out->area_id = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if ((memacc_config != NULL_PTR) && (idx < MEMACC_MAX_ADDRESS_AREAS) &&
        (memacc_areas[idx].status == MEMACC_JOB_PENDING))
    {
        MemAcc_AreaStateType *st = &memacc_areas[idx];
        st->result               = outcome;
        st->processed            = done_len;
        st->status               = MEMACC_JOB_IDLE;
        st->cancel_requested     = FALSE;
        if (grant_lock)
        {
            st->locked   = TRUE;
            out->lock_cb = st->lock_cb;
        }
        else
        {
            out->end_cb  = memacc_config->areas[idx].job_end_notification;
            out->area_id = memacc_config->areas[idx].area_id;
        }
    }
    memacc_active_area = MEMACC_NO_AREA;
    memacc_hw_issued   = FALSE;
    memacc_running     = FALSE;
    SchM_Exit_MemAcc_MEMACC_STATE();
}

static MEMACC_SEC_CODE boolean
memacc_has_hw_id(MemAcc_HwIdType hw_id)
{
    boolean found = FALSE;
    for (uint16 i = 0u; !found && (i < memacc_config->area_count); ++i)
    {
        const MemAcc_AddressAreaConfigType *area = &memacc_config->areas[i];
        for (uint16 s = 0u; s < area->sub_area_count; ++s)
        {
            if (area->sub_areas[s].hw_id == hw_id)
            {
                found = TRUE;
                break;
            }
        }
    }
    return found;
}

static MEMACC_SEC_CODE void
memacc_release_running(boolean hw_issued, boolean consume_retry)
{
    SchM_Enter_MemAcc_MEMACC_STATE();
    memacc_hw_issued = hw_issued;
    if (consume_retry && (memacc_active_area != MEMACC_NO_AREA) && (memacc_areas[memacc_active_area].retries_left > 0u))
    {
        --memacc_areas[memacc_active_area].retries_left;
    }
    memacc_running = FALSE;
    SchM_Exit_MemAcc_MEMACC_STATE();
}

#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"

MEMACC_SEC_CODE void
MemAcc_Init(const MemAcc_ConfigType *ConfigPtr)
{
    if (!memacc_valid_config(ConfigPtr))
    {
        memacc_report_det(MEMACC_API_INIT, MEMACC_E_PARAM_POINTER);
    }
    else
    {
        SchM_Enter_MemAcc_MEMACC_STATE();
        memacc_config      = ConfigPtr;
        memacc_active_area = MEMACC_NO_AREA;
        memacc_hw_issued   = FALSE;
        memacc_running     = FALSE;
        for (uint16 i = 0u; i < MEMACC_MAX_ADDRESS_AREAS; ++i)
        {
            const MemAcc_AreaStateType empty = {
                MEMACC_NO_JOB,
                MEMACC_JOB_IDLE,
                MEMACC_OK,
                0u,
                0u,
                0u,
                0u,
                0u,
                0u,
                NULL_PTR,
                NULL_PTR,
                0u,
                NULL_PTR,
                FALSE,
                FALSE,
                0u,
                0u,
                NULL_PTR};
            memacc_areas[i] = empty;
        }
        SchM_Exit_MemAcc_MEMACC_STATE();
    }
}

MEMACC_SEC_CODE void
MemAcc_DeInit(void)
{
    boolean uninit = FALSE;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        uninit = TRUE;
    }
    else
    {
        memacc_config      = NULL_PTR;
        memacc_active_area = MEMACC_NO_AREA;
        memacc_hw_issued   = FALSE;
        memacc_running     = FALSE;
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (uninit)
    {
        memacc_report_det(MEMACC_API_DEINIT, MEMACC_E_UNINIT);
    }
}

static MEMACC_SEC_CODE void
memacc_prepare_cancel(MemAcc_AddressAreaIdType area_id, MemAcc_CancelPlanType *plan)
{
    plan->error       = 0u;
    plan->found_idx   = MEMACC_NO_AREA;
    plan->cancel_fls  = FALSE;
    plan->cancel_drv  = NULL_PTR;
    plan->cancel_inst = 0u;
    plan->notify_cb   = NULL_PTR;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        plan->error = MEMACC_E_UNINIT;
    }
    else
    {
        plan->found_idx = memacc_find_area(area_id);
        if ((plan->found_idx == MEMACC_NO_AREA) || (plan->found_idx >= MEMACC_MAX_ADDRESS_AREAS))
        {
            plan->error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else if (memacc_areas[plan->found_idx].status == MEMACC_JOB_PENDING)
        {
            if ((memacc_active_area == plan->found_idx) && memacc_hw_issued)
            {
                const MemAcc_SubAddressAreaConfigType *sub =
                    &memacc_config->areas[plan->found_idx].sub_areas[memacc_areas[plan->found_idx].sub_index];
                memacc_areas[plan->found_idx].cancel_requested = TRUE;
                plan->cancel_fls                               = sub->use_fls_backend;
                plan->cancel_drv                               = sub->driver;
                plan->cancel_inst                              = sub->mem_instance_id;
            }
            else
            {
                memacc_areas[plan->found_idx].status           = MEMACC_JOB_IDLE;
                memacc_areas[plan->found_idx].result           = MEMACC_CANCELED;
                memacc_areas[plan->found_idx].cancel_requested = FALSE;
                if (memacc_active_area == plan->found_idx)
                {
                    memacc_active_area = MEMACC_NO_AREA;
                }
                plan->notify_cb = memacc_config->areas[plan->found_idx].job_end_notification;
            }
        }
        else
        {
            /* Nothing pending on this address area. */
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
}

MEMACC_SEC_CODE void
MemAcc_Cancel(MemAcc_AddressAreaIdType AddressAreaId)
{
    MemAcc_CancelPlanType plan = {0u, MEMACC_NO_AREA, FALSE, NULL_PTR, 0u, NULL_PTR};
    memacc_prepare_cancel(AddressAreaId, &plan);
    if (plan.error != 0u)
    {
        memacc_report_det(MEMACC_API_CANCEL, plan.error);
    }
    if (plan.cancel_fls)
    {
        Fls_Cancel();
        if (Fls_GetStatus() != MEMIF_BUSY)
        {
            MemAcc_FinishOutType done_out = {NULL_PTR, 0u, NULL_PTR};
            memacc_finish_area(plan.found_idx, MEMACC_CANCELED, 0u, FALSE, &done_out);
            plan.notify_cb = done_out.end_cb;
        }
    }
    else if ((plan.cancel_drv != NULL_PTR) && (plan.cancel_drv->propagate_error != NULL_PTR))
    {
        plan.cancel_drv->propagate_error(plan.cancel_inst);
    }
    else
    {
        /* No in-flight hardware driver to cancel. */
    }
    if (plan.notify_cb != NULL_PTR)
    {
        plan.notify_cb(AddressAreaId, MEMACC_CANCELED);
    }
}

MEMACC_SEC_CODE MemAcc_JobResultType
MemAcc_GetJobResult(MemAcc_AddressAreaIdType AddressAreaId)
{
    MemAcc_JobResultType res   = MEMACC_FAILED;
    uint8                error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else
        {
            res = memacc_areas[idx].result;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_GET_JOB_RESULT, error);
    }
    return res;
}

MEMACC_SEC_CODE MemAcc_JobStatusType
MemAcc_GetJobStatus(MemAcc_AddressAreaIdType AddressAreaId)
{
    MemAcc_JobStatusType status = MEMACC_JOB_IDLE;
    uint8                error  = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else
        {
            status = memacc_areas[idx].status;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_GET_JOB_STATUS, error);
    }
    return status;
}

MEMACC_SEC_CODE MemAcc_LengthType
MemAcc_GetProcessedLength(MemAcc_AddressAreaIdType AddressAreaId)
{
    MemAcc_LengthType processed = 0u;
    uint8             error     = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else
        {
            processed = memacc_areas[idx].processed;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_GET_PROCESSED_LEN, error);
    }
    return processed;
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_GetMemoryInfo(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       Address,
    MemAcc_MemoryInfoType   *MemoryInfoPtr)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else if (MemoryInfoPtr == NULL_PTR)
    {
        error = MEMACC_E_PARAM_POINTER;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else
        {
            const uint16 sub_idx = memacc_find_sub_area(&memacc_config->areas[idx], Address, 1u);
            if (sub_idx == MEMACC_NO_AREA)
            {
                error = MEMACC_E_PARAM_ADDRESS_LENGTH;
            }
            else
            {
                const MemAcc_SubAddressAreaConfigType *sub = &memacc_config->areas[idx].sub_areas[sub_idx];
                MemoryInfoPtr->LogicalStartAddress         = sub->logical_start;
                MemoryInfoPtr->PhysicalStartAddress        = sub->physical_start;
                MemoryInfoPtr->MaxOffset                   = sub->length;
                MemoryInfoPtr->EraseSectorSize             = sub->sector_size;
                MemoryInfoPtr->EraseSectorBurstSize        = sub->sector_size;
                MemoryInfoPtr->ReadPageSize                = sub->read_page_size;
                MemoryInfoPtr->WritePageSize               = sub->write_page_size;
                MemoryInfoPtr->WritePageBurstSize          = sub->write_page_size;
                MemoryInfoPtr->HwId                        = sub->hw_id;
                rc                                         = E_OK;
            }
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_GET_MEMORY_INFO, error);
    }
    return rc;
}

MEMACC_SEC_CODE void
MemAcc_GetJobInfo(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_JobInfoType *JobInfoPtr)
{
    uint8 error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else if (JobInfoPtr == NULL_PTR)
    {
        error = MEMACC_E_PARAM_POINTER;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else
        {
            const MemAcc_AreaStateType            *st  = &memacc_areas[idx];
            const MemAcc_SubAddressAreaConfigType *sub = &memacc_config->areas[idx].sub_areas[st->sub_index];
            JobInfoPtr->LogicalAddress                 = st->logical;
            JobInfoPtr->Length                         = st->length;
            JobInfoPtr->HwId                           = sub->hw_id;
            JobInfoPtr->MemInstanceId                  = sub->mem_instance_id;
            JobInfoPtr->MemAddress                     = st->physical;
            JobInfoPtr->MemLength                      = st->length;
            JobInfoPtr->CurrentJob                     = st->job_type;
            JobInfoPtr->MemResult                      = st->result;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_GET_JOB_INFO, error);
    }
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_Read(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       SourceAddress,
    MemAcc_DataType         *DestinationDataPtr,
    MemAcc_LengthType        Length)
{
    return memacc_enqueue(
        MEMACC_API_READ,
        AddressAreaId,
        MEMACC_READ_JOB,
        SourceAddress,
        Length,
        DestinationDataPtr,
        NULL_PTR);
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_Write(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       TargetAddress,
    const MemAcc_DataType   *SourceDataPtr,
    MemAcc_LengthType        Length)
{
    return memacc_enqueue(
        MEMACC_API_WRITE,
        AddressAreaId,
        MEMACC_WRITE_JOB,
        TargetAddress,
        Length,
        NULL_PTR,
        SourceDataPtr);
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_Erase(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType TargetAddress, MemAcc_LengthType Length)
{
    return memacc_enqueue(MEMACC_API_ERASE, AddressAreaId, MEMACC_ERASE_JOB, TargetAddress, Length, NULL_PTR, NULL_PTR);
}

#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"

#if (MEMACC_COMPARE_API == STD_ON)
#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"
MEMACC_SEC_CODE Std_ReturnType
MemAcc_Compare(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       SourceAddress,
    const MemAcc_DataType   *DataPtr,
    MemAcc_LengthType        Length)
{
    return memacc_enqueue(
        MEMACC_API_COMPARE,
        AddressAreaId,
        MEMACC_COMPARE_JOB,
        SourceAddress,
        Length,
        NULL_PTR,
        DataPtr);
}
#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"
#endif

#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"

MEMACC_SEC_CODE Std_ReturnType
MemAcc_BlankCheck(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType TargetAddress, MemAcc_LengthType Length)
{
    return memacc_enqueue(
        MEMACC_API_BLANK_CHECK,
        AddressAreaId,
        MEMACC_BLANKCHECK_JOB,
        TargetAddress,
        Length,
        NULL_PTR,
        NULL_PTR);
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_HwSpecificService(
    MemAcc_AddressAreaIdType  AddressAreaId,
    MemAcc_HwIdType           HwId,
    MemAcc_MemHwServiceIdType HwServiceId,
    MemAcc_DataType          *DataPtr,
    MemAcc_LengthType        *LengthPtr)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else if ((memacc_areas[idx].status == MEMACC_JOB_PENDING) || memacc_areas[idx].locked)
        {
            error = MEMACC_E_BUSY;
        }
        else
        {
            uint16                              sub_idx = MEMACC_NO_AREA;
            const MemAcc_AddressAreaConfigType *area    = &memacc_config->areas[idx];
            for (uint16 s = 0u; s < area->sub_area_count; ++s)
            {
                if (area->sub_areas[s].hw_id == HwId)
                {
                    sub_idx = s;
                    break;
                }
            }
            if (sub_idx == MEMACC_NO_AREA)
            {
                error = MEMACC_E_PARAM_HW_ID;
            }
            else if (
                (area->sub_areas[sub_idx].use_fls_backend == FALSE) && (area->sub_areas[sub_idx].driver != NULL_PTR) &&
                (area->sub_areas[sub_idx].driver->hw_specific != NULL_PTR))
            {
                MemAcc_AreaStateType *st = &memacc_areas[idx];
                st->job_type             = MEMACC_MEMHWSPECIFIC_JOB;
                st->status               = MEMACC_JOB_PENDING;
                st->sub_index            = sub_idx;
                st->logical              = 0u;
                st->physical             = 0u;
                st->hw_service           = HwServiceId;
                st->read_ptr             = DataPtr;
                st->hw_length_ptr        = LengthPtr;
                st->length               = (LengthPtr != NULL_PTR) ? *LengthPtr : 0u;
                st->processed            = 0u;
                st->retries_left         = 0u;
                st->cancel_requested     = FALSE;
                rc                       = E_OK;
            }
            else
            {
                /* Target driver exposes no hardware-specific service. */
            }
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_HW_SPECIFIC, error);
    }
    return rc;
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_RequestLock(
    MemAcc_AddressAreaIdType               AddressAreaId,
    MemAcc_AddressType                     Address,
    MemAcc_LengthType                      Length,
    MemAcc_ApplicationLockNotificationType LockNotificationFctPtr)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else if (LockNotificationFctPtr == NULL_PTR)
    {
        error = MEMACC_E_PARAM_POINTER;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if (idx == MEMACC_NO_AREA)
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else if ((memacc_areas[idx].status == MEMACC_JOB_PENDING) || memacc_areas[idx].locked)
        {
            error = MEMACC_E_BUSY;
        }
        else
        {
            const MemAcc_AddressAreaConfigType *area = &memacc_config->areas[idx];
            const uint16 sub_idx = (Length == 0u) ? MEMACC_NO_AREA : memacc_find_sub_area(area, Address, Length);
            if (sub_idx == MEMACC_NO_AREA)
            {
                error = MEMACC_E_PARAM_ADDRESS_LENGTH;
            }
            else
            {
                const MemAcc_SubAddressAreaConfigType *sub = &area->sub_areas[sub_idx];
                MemAcc_AreaStateType                  *st  = &memacc_areas[idx];
                /* SWS_MemAcc_00092 keeps the last result until this request completes. */
                st->job_type         = MEMACC_REQUESTLOCK_JOB;
                st->status           = MEMACC_JOB_PENDING;
                st->sub_index        = sub_idx;
                st->logical          = Address;
                st->physical         = sub->physical_start + (Address - sub->logical_start);
                st->length           = Length;
                st->processed        = 0u;
                st->lock_start       = Address;
                st->lock_length      = Length;
                st->lock_cb          = LockNotificationFctPtr;
                st->cancel_requested = FALSE;
                rc                   = E_OK;
            }
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_REQUEST_LOCK, error);
    }
    return rc;
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_ReleaseLock(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType Address, MemAcc_LengthType Length)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else
    {
        const uint16 idx = memacc_find_area(AddressAreaId);
        if ((idx == MEMACC_NO_AREA) || (idx >= MEMACC_MAX_ADDRESS_AREAS))
        {
            error = MEMACC_E_PARAM_ADDRESS_AREA_ID;
        }
        else if (
            memacc_areas[idx].locked && (memacc_areas[idx].lock_start == Address) &&
            (memacc_areas[idx].lock_length == Length))
        {
            memacc_areas[idx].locked      = FALSE;
            memacc_areas[idx].lock_start  = 0u;
            memacc_areas[idx].lock_length = 0u;
            memacc_areas[idx].lock_cb     = NULL_PTR;
            rc                            = E_OK;
        }
        else
        {
            error = MEMACC_E_PARAM_ADDRESS_LENGTH;
        }
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_RELEASE_LOCK, error);
    }
    return rc;
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_ActivateMem(MemAcc_AddressType HeaderAddress, MemAcc_HwIdType HwId)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    (void)HeaderAddress;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else if (!memacc_has_hw_id(HwId))
    {
        error = MEMACC_E_PARAM_HW_ID;
    }
    else
    {
        rc = E_OK;
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_ACTIVATE_MEM, error);
    }
    return rc;
}

MEMACC_SEC_CODE Std_ReturnType
MemAcc_DeactivateMem(MemAcc_AddressType HeaderAddress, MemAcc_HwIdType HwId)
{
    Std_ReturnType rc    = E_NOT_OK;
    uint8          error = 0u;
    (void)HeaderAddress;
    SchM_Enter_MemAcc_MEMACC_STATE();
    if (memacc_config == NULL_PTR)
    {
        error = MEMACC_E_UNINIT;
    }
    else if (!memacc_has_hw_id(HwId))
    {
        error = MEMACC_E_PARAM_HW_ID;
    }
    else if (memacc_hw_issued)
    {
        error = MEMACC_E_BUSY;
    }
    else
    {
        rc = E_OK;
    }
    SchM_Exit_MemAcc_MEMACC_STATE();
    if (error != 0u)
    {
        memacc_report_det(MEMACC_API_DEACTIVATE_MEM, error);
    }
    return rc;
}

MEMACC_SEC_CODE void
MemAcc_MainFunction(void)
{
    MemAcc_DispatchType  disp;
    MemAcc_FinishOutType done_out     = {NULL_PTR, 0u, NULL_PTR};
    MemAcc_JobResultType final_result = MEMACC_FAILED;
    memacc_claim_dispatch(&disp);
    if (disp.valid)
    {
        if (disp.snapshot.job_type == MEMACC_REQUESTLOCK_JOB)
        {
            final_result = MEMACC_OK;
            memacc_finish_area(disp.area_index, final_result, 0u, TRUE, &done_out);
        }
        else if (!disp.already_issued)
        {
            const Std_ReturnType issued = (disp.sub_cfg->use_fls_backend == TRUE)
                ? memacc_issue_fls(&disp.snapshot)
                : memacc_issue_driver(disp.sub_cfg, &disp.snapshot);
            if (issued == E_OK)
            {
                memacc_release_running(TRUE, FALSE);
            }
            else
            {
                memacc_finish_area(disp.area_index, final_result, 0u, FALSE, &done_out);
            }
        }
        else if (memacc_poll_lower(disp.sub_cfg, &final_result))
        {
            if (disp.snapshot.cancel_requested)
            {
                final_result = MEMACC_CANCELED;
            }
            if ((final_result == MEMACC_FAILED) && (disp.snapshot.retries_left > 0u))
            {
                memacc_release_running(FALSE, TRUE);
            }
            else
            {
                const MemAcc_LengthType done = (final_result == MEMACC_OK) ? disp.snapshot.length : 0u;
                memacc_finish_area(disp.area_index, final_result, done, FALSE, &done_out);
            }
        }
        else
        {
            memacc_release_running(TRUE, FALSE);
        }
        if (done_out.lock_cb != NULL_PTR)
        {
            done_out.lock_cb();
        }
        else if (done_out.end_cb != NULL_PTR)
        {
            done_out.end_cb(done_out.area_id, final_result);
        }
        else
        {
            /* No callback configured. */
        }
    }
}

#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"
