/** HostBatch application observing the Dem service and cross-process state. */
#include "Dem.h"
#include "Dem_Dcm.h"
#include "Rte_Ingress.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint8 phase;

static void expect(boolean ok)
{
    if (!ok) {
        abort();
    }
}

static uint8 read_status(Dem_EventIdType event)
{
    uint8 status = 0u;
    expect(Dem_GetEventUdsStatus(event, &status) == E_OK);
    return status;
}

static void report_events(void)
{
    expect(Rte_Call_DiagnosticMonitor_SetEventStatus(DEM_EVENT_STATUS_PREFAILED) == E_NOT_OK);
    expect(read_status(1u) == 0x50u);
    expect(Rte_Call_EnableCondition_SetEnableCondition(TRUE) == E_OK);
    expect(Dem_DisableDTCSetting(0u) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_NOT_OK);
    expect(Dem_EnableDTCSetting(0u) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PREFAILED) == E_OK);
    expect(read_status(1u) == 0x50u);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_PREFAILED) == E_OK);
    expect(read_status(1u) == 0x27u);
    expect(Dem_SetOperationCycleState(0u, DEM_CYCLE_STATE_END) == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_NOT_OK);
    expect(Rte_Call_OperationCycle_RestartOperationCycle() == E_OK);
    expect(Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED) == E_OK);
    expect(read_status(1u) == 0x2Fu);
    (void)Dem_SetEventStatus(2u, DEM_EVENT_STATUS_FAILED);
    expect(read_status(2u) == 0x2Fu);
}

static void check_filter(void)
{
    uint8 status;
    uint32 dtc;
    uint16 count;
    expect(Dem_GetDTCStatusAvailabilityMask(0u, &status, DEM_DTC_ORIGIN_PRIMARY_MEMORY) == E_OK);
    expect(status == 0x7Fu);
    expect(Dem_SetDTCFilter(0u,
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
Ingress_CODE void Ingress_Periodic(void)
{
    const char *const mode = getenv("AUTRA_TEST_DEM_OPERATION");
    if (phase == 0u) {
        (void)fprintf(
            stderr, "dem-start=%02x,%02x\n", (unsigned)read_status(1u), (unsigned)read_status(2u));
        if ((mode != NULL) && (strcmp(mode, "report") == 0)) {
            report_events();
            check_filter();
            phase = 2u;
        } else if ((mode != NULL) && (strcmp(mode, "clear") == 0)) {
            expect(Dem_SelectDTC(
                       0u, 0x123456u, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY) == E_OK);
            expect(Dem_ClearDTC(0u) == DEM_PENDING);
        } else {
            phase = 2u;
        }
        if (phase == 0u) {
            phase = 1u;
        }
    } else if (phase == 1u) {
        const Std_ReturnType result = Dem_ClearDTC(0u);
        if (result != DEM_PENDING) {
            expect(result == E_OK);
            expect(read_status(1u) == 0x50u);
            (void)fprintf(stderr, "dem-clear-ok\n");
            phase = 2u;
        }
    } else {
        /* Completed. */
    }
}

Ingress_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (unsigned i = 0u; i < 4u; ++i) {
        Data[i] = 0u;
    }
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
