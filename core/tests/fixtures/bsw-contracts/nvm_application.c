/** HostBatch application for independently observing NvM recovery and asynchronous jobs. */
#include "Crc.h"
#include "NvM.h"
#include "Rte_Ingress.h"
#include <stdio.h>
#include <stdlib.h>

static uint8                 phase;
static uint8                 data[2];
static uint8                 written[2];
static NvM_RequestResultType startup_result;

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    static const uint8    vector[] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
    NvM_RequestResultType result;
    if (phase == 0u)
    {
        if ((Crc_CalculateCRC8(vector, sizeof(vector), 0u, TRUE) != 0x4Bu) ||
            (Crc_CalculateCRC8H2F(vector, sizeof(vector), 0u, TRUE) != 0xDFu) ||
            (Crc_CalculateCRC16(vector, sizeof(vector), 0u, TRUE) != 0x29B1u) ||
            (Crc_CalculateCRC32(&vector[3], 6u, Crc_CalculateCRC32(vector, 3u, 0u, TRUE), FALSE) != 0xCBF43926u) ||
            (NvM_GetErrorStatus(2u, &startup_result) != E_OK) || (NvM_ReadBlock(2u, data) != E_OK))
        {
            abort();
        }
        ++phase;
    }
    else if (phase == 1u)
    {
        const char *value = getenv("AUTRA_TEST_NVM_VALUE");
        if (NvM_GetErrorStatus(2u, &result) != E_OK)
        {
            abort();
        }
        if (result == NVM_REQ_PENDING)
        {
            return;
        }
        (void)fprintf(
            stderr,
            "nv-test startup=%u read=%u value=%02x%02x\n",
            (unsigned)startup_result,
            (unsigned)result,
            (unsigned)data[0],
            (unsigned)data[1]);
        if (value != NULL)
        {
            written[0] = (uint8)value[0];
            written[1] = (uint8)value[1];
            if (NvM_WriteBlock(2u, written) != E_OK)
            {
                abort();
            }
        }
        ++phase;
    }
    else if (phase == 2u)
    {
        if (NvM_GetErrorStatus(2u, &result) != E_OK)
        {
            abort();
        }
        if (result == NVM_REQ_PENDING)
        {
            return;
        }
        (void)fprintf(stderr, "nv-test final=%u\n", (unsigned)result);
        ++phase;
    }
    else
    {
        /* The test already recorded the result. */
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
