/** HostBatch application observing the Dem service and cross-process state. */
#include "Dem.h"
#include "Dem_Cfg.h"
#include "FiM.h"
#include "Dem_Dcm.h"
#include "Rte_Ingress.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint8 phase;

static void
expect(boolean ok)
{
    if (!ok)
    {
        abort();
    }
}

static uint8
read_status(Dem_EventIdType event)
{
    uint8 status = 0u;
    if (event == 1u)
    {
        expect(Rte_Call_DiagnosticInfo_GetEventUdsStatus(&status) == E_OK);
    }
    else
    {
        expect(event == 2u && Rte_Call_DiagnosticInfoShutdown_GetEventUdsStatus(&status) == E_OK);
    }
    return status;
}

static uint8 monitor_changes;
static uint8 uds_changes;
static uint8 init_reason;

Std_ReturnType
App_DemInitMonitorForCounter(Dem_InitMonitorReasonType reason)
{
    init_reason = reason;
    return E_OK;
}

Std_ReturnType
App_DemTriggerOnEventUdsStatus(Dem_UdsStatusByteType previous, Dem_UdsStatusByteType current)
{
    expect(previous != current && read_status(1u) == current);
    ++uds_changes;
    return E_OK;
}

Std_ReturnType
App_DemTriggerOnMonitorStatus(void)
{
    uint8 status = 0xffu;
    expect(Dem_GetMonitorStatus(1u, &status) == E_OK);
    expect(status <= 3u);
    ++monitor_changes;
    return E_OK;
}

static void
report_events(void)
{
    sint8                fdc       = 42;
    Dem_MaxDataValueType data      = {0x75u};
    uint16               size      = sizeof(data);
    boolean              available = FALSE;
    uint32               dtc       = 0u;
    uint8                monitor   = 0u;
    expect(Rte_Call_DiagnosticInfo_GetEventAvailable(&available) == E_OK && available);
    expect(Rte_Call_DiagnosticInfo_GetMonitorStatus(&monitor) == E_OK);
    expect(monitor == DEM_MONITOR_STATUS_TNCTOC);
    expect(Rte_Call_DiagnosticInfo_GetDTCOfEvent(DEM_DTC_FORMAT_UDS, &dtc) == E_OK);
    expect(dtc == 0x123456u);
    expect(
        Rte_Call_DiagnosticInfo_GetEventExtendedDataRecordEx(1u, data, &size) ==
        RTE_E_DiagnosticInfo_DEM_NO_SUCH_ELEMENT);
    expect(
        Rte_Call_DiagnosticInfo_GetEventFreezeFrameDataEx(1u, 0x1234u, data, &size) ==
        RTE_E_DiagnosticInfo_DEM_NO_SUCH_ELEMENT);
    expect(size == sizeof(data) && data[0] == 0x75u);
    expect(
        Rte_Call_DiagnosticInfoShutdown_GetFaultDetectionCounter(&fdc) == RTE_E_DiagnosticInfo_DEM_E_NO_FDC_AVAILABLE);
    expect(fdc == 42);
    expect(Rte_Call_DiagnosticMonitor_SetEventStatus(DEM_EVENT_STATUS_PREFAILED) == E_NOT_OK);
    expect(read_status(1u) == 0x50u);
    expect(Rte_Call_EnableCondition_SetEnableCondition(TRUE) == E_OK);
    expect(Dem_DisableDTCSetting(0u) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_NOT_OK);
    expect(Dem_EnableDTCSetting(0u) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PREFAILED) == E_OK);
    expect(read_status(1u) == 0x50u);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PREFAILED) == E_OK);
    expect(read_status(1u) == 0x50u);
    expect(monitor_changes == 1u && uds_changes == 0u);
    expect(Dem_SetOperationCycleState(0u, DEM_CYCLE_STATE_END) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_NOT_OK);
    expect(Rte_Call_OperationCycle_RestartOperationCycle() == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_OK);
    expect(read_status(1u) == 0x65u);
    (void)Dem_SetEventStatus(2u, DEM_EVENT_STATUS_FAILED);
    expect(read_status(2u) == 0x50u);
}

static void
check_order(uint32 most_recent)
{
    uint32 dtc;
    expect(Dem_GetDTCByOccurrenceTime(0u, 1u, &dtc) == E_OK && dtc == 0x123456u);
    expect(Dem_GetDTCByOccurrenceTime(0u, 2u, &dtc) == E_OK && dtc == most_recent);
    expect(Dem_GetDTCByOccurrenceTime(0u, 3u, &dtc) == E_OK && dtc == 0x123456u);
    expect(Dem_GetDTCByOccurrenceTime(0u, 4u, &dtc) == E_OK && dtc == 0x654321u);
}

static void
check_filter(void)
{
    uint8  status;
    uint32 dtc;
    uint16 count;
    expect(Dem_GetDTCStatusAvailabilityMask(0u, &status, DEM_DTC_ORIGIN_PRIMARY_MEMORY) == E_OK);
    expect(status == 0x7Fu);
    expect(
        Dem_SetDTCFilter(
            0u,
            DEM_UDS_STATUS_CDTC,
            DEM_DTC_FORMAT_UDS,
            DEM_DTC_ORIGIN_PRIMARY_MEMORY,
            FALSE,
            0u,
            FALSE) == E_OK);
    expect(Dem_GetNumberOfFilteredDTC(0u, &count) == E_OK);
    expect(count == 2u);
    expect(Dem_GetNextFilteredDTC(0u, &dtc, &status) == E_OK);
    expect(dtc == 0x123456u);
    expect(status == 0x2Fu);
    expect(Dem_GetNextFilteredDTC(0u, &dtc, &status) == E_OK);
    expect(dtc == 0x654321u);
    expect(Dem_GetNextFilteredDTC(0u, &dtc, &status) == DEM_NO_SUCH_ELEMENT);
}

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    const char *const mode = getenv("AUTRA_TEST_DEM_OPERATION");
    if (phase == 0u)
    {
        if ((mode != NULL) && (strcmp(mode, "fim") == 0))
        {
            boolean permission = FALSE;
            expect(Rte_Call_Func_Drive_GetFunctionPermission(&permission) == E_OK && permission);
            expect(Dem_SetEventStatus(2u, DEM_EVENT_STATUS_FAILED) == E_OK);
            expect(Rte_Call_Func_Drive_GetFunctionPermission(&permission) == E_OK && !permission);
            expect(FiM_GetFunctionPermission(17u, &permission) == E_OK && permission);
            expect(Dem_SetEventStatus(2u, DEM_EVENT_STATUS_PASSED) == E_OK);
            expect(Rte_Call_Func_Drive_GetFunctionPermission(&permission) == E_OK && permission);
            (void)fprintf(stderr, "fim-permission-ok\n");
            phase = 2u;
            return;
        }
        if ((read_status(1u) == 0x6cu) && (read_status(2u) == 0x6cu))
        {
            check_order((mode != NULL && strcmp(mode, "restored-refail") == 0) ? 0x123456u : 0x654321u);
        }
        (void)fprintf(stderr, "dem-start=%02x,%02x\n", (unsigned)read_status(1u), (unsigned)read_status(2u));
        if ((mode != NULL) && (strcmp(mode, "report") == 0))
        {
            report_events();
            phase = 3u;
        }
        else if ((mode != NULL) && (strcmp(mode, "refail") == 0))
        {
            expect(Dem_SetEnableCondition(3u, TRUE) == E_OK);
            expect(Dem_SetEventStatus(2u, DEM_EVENT_STATUS_FAILED) == E_OK);
            expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PASSED) == E_OK);
            expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_OK);
            phase = 4u;
        }
        else if ((mode != NULL) && (strcmp(mode, "clear") == 0))
        {
            expect(Dem_SelectDTC(0u, 0x123456u, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY) == E_OK);
            expect(Dem_ClearDTC(0u) == DEM_PENDING);
        }
        else
        {
            phase = 2u;
        }
        if (phase == 0u)
        {
            phase = 1u;
        }
    }
    else if (phase == 4u)
    {
        check_order(0x123456u);
        (void)fprintf(stderr, "dem-refail-ok\n");
        phase = 2u;
    }
    else if (phase == 3u)
    {
        check_filter();
        check_order(0x654321u);
        expect(monitor_changes == 3u && uds_changes == 3u && init_reason == 2u);
        (void)fprintf(stderr, "dem-callbacks-ok\n");
        phase = 2u;
    }
    else if (phase == 1u)
    {
        const Std_ReturnType result = Dem_ClearDTC(0u);
        if (result != DEM_PENDING)
        {
            if (getenv("AUTRA_TEST_NV_STORE_WRITE_FAILURE") != NULL)
            {
                expect(result == DEM_CLEAR_MEMORY_ERROR);
                (void)fprintf(stderr, "dem-clear-error\n");
                phase = 2u;
                return;
            }
            expect(result == E_OK);
            expect(init_reason == 1u);
            expect(read_status(1u) == 0x50u);
            (void)fprintf(stderr, "dem-clear-ok\n");
            phase = 2u;
        }
    }
    else
    {
        /* Completed. */
    }
}

Ingress_SEC_CODE Std_ReturnType
Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (unsigned i = 0u; i < 4u; ++i)
    {
        Data[i] = 0u;
    }
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
