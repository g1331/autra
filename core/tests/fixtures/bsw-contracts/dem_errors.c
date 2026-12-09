/** Probe DET diagnostic event parameter checks without an active RTE. */
#include "Dem.h"
#include "Dem_Dcm.h"
#include "Det.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static Std_ReturnType Development(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    (void)printf(
        "%u/%u/%u/%u\n",
        (unsigned)module,
        (unsigned)instance,
        (unsigned)api,
        (unsigned)error);
    assert(fflush(stdout) == 0);
    return E_OK;
}

int main(int argc, char **argv)
{
    static const Det_ErrorHookType errors[] = {Development};
    static const Det_ConfigType det = {errors, 1u, NULL_PTR, 0u};
    Det_Init(&det);
    if (argc != 2) {
        return 1;
    }
    if (strcmp(argv[1], "uninit") == 0) {
        (void)Dem_SetEventStatus(1u, DEM_EVENT_STATUS_FAILED);
    } else {
        Dem_PreInit();
        Dem_Init(NULL_PTR);
        if (strcmp(argv[1], "event") == 0) {
            (void)Dem_SetEventStatus(99u, DEM_EVENT_STATUS_FAILED);
        } else if (strcmp(argv[1], "status") == 0) {
            (void)Dem_GetEventUdsStatus(1u, NULL_PTR);
        } else if (strcmp(argv[1], "cycle") == 0) {
            (void)Dem_RestartOperationCycle(99u);
        } else if (strcmp(argv[1], "condition") == 0) {
            (void)Dem_SetEnableCondition(99u, TRUE);
        } else {
            (void)Dem_SelectDTC(0u, 0x1000000u, DEM_DTC_FORMAT_UDS, DEM_DTC_ORIGIN_PRIMARY_MEMORY);
        }
    }
    return 2;
}
