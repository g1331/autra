/** Probe DET diagnostic event parameter checks without an active RTE. */
#include "Dem.h"
#include "Dem_Cfg.h"
#include "Dem_Dcm.h"
#include "Det.h"
#include "FiM.h"
#include "NvM.h"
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
        NvM_Init(NULL_PTR);
        Dem_PreInit();
        FiM_Init(NULL_PTR);
        if (strcmp(argv[1], "stale") == 0) {
            uint8 status = 0u;
            memset(Dem_NvRam, 0xff, DEM_IMAGE_SIZE);
            if (NvM_ReadBlock(DEM_NVM_BLOCK_ID, NULL_PTR) != E_OK) {
                return 3;
            }
            Dem_Init(NULL_PTR);
            return ((Dem_GetEventUdsStatus(1u, &status) == E_OK) && (status == 0x50u) &&
                    (Dem_GetEventUdsStatus(2u, &status) == E_OK) && (status == 0x50u))
                ? 0
                : 4;
        }
        Dem_Init(NULL_PTR);
        if (strcmp(argv[1], "lock") == 0) {
            if ((Dem_SelectDTC(0u, 0x123456u, 1u, 1u) != E_OK) ||
                (Dem_DisableDTCRecordUpdate(0u) != E_OK) ||
                (Dem_SelectDTC(0u, 0x654321u, 1u, 1u) != E_OK)) {
                return 5;
            }
            (void)Dem_DisableDTCRecordUpdate(0u);
        } else if (strcmp(argv[1], "selection") == 0) {
            (void)Dem_GetDTCSelectionResult(0u);
        } else if (strcmp(argv[1], "clear") == 0) {
            (void)Dem_ClearDTC(0u);
        } else if (strcmp(argv[1], "monitor") == 0) {
            (void)Dem_GetMonitorStatus(1u, NULL_PTR);
        } else if (strcmp(argv[1], "internal") == 0) {
            (void)Dem_SetEventStatus(2u, DEM_EVENT_STATUS_PREPASSED);
        } else if (strcmp(argv[1], "event") == 0) {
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
