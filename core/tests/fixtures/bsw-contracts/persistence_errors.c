/** Independent consumer of the Fee/NvM development error and rejection contracts.
 * Verifies: SWS_Fee_00125, 00135, 00137, 00139, 00140, 00145, 00165.
 * Verifies: SWS_NvM_00611, 00612, 00620, 00646.
 */
#include "Det.h"
#include "Fee.h"
#include "NvM.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static const Fee_BlockType slots[] = {{1u, 5u, FALSE, 0u}, {2u, 5u, FALSE, 0u}};
static uint32 index[2];
static uint8 workspace[64];
static const Fee_ConfigType fee_config = {
    slots,
    2u,
    0u,
    512u,
    256u,
    32u,
    0u,
    index,
    workspace,
    sizeof(workspace),
    0u,
    NULL_PTR,
    NULL_PTR};
static uint8 data[5];
static NvM_RequestResultType status = 0xFFu;
static unsigned runtime_reports;

static Std_ReturnType Development(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    /* Fee_GetStatus takes FEE_STATE. A report under that lock cannot pass this hook. */
    assert(Fee_GetStatus() != MEMIF_BUSY);
    assert(status == 0xFFu);
    if ((module == 20u) && (error != 0x14u)) {
        NvM_RequestResultType result = 0xFFu;
        assert(NvM_GetErrorStatus(2u, &result) == E_OK);
        assert(result == ((error == 0x15u) ? NVM_REQ_PENDING : NVM_REQ_OK));
    }
    (void)printf(
        "%u/%u/%u/%u\n",
        (unsigned)module,
        (unsigned)instance,
        (unsigned)api,
        (unsigned)error);
    assert(fflush(stdout) == 0);
    return E_OK;
}

static Std_ReturnType Runtime(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    assert(module == 21u && instance == 0u && api == 7u && error == 6u);
    assert(Fee_GetStatus() == MEMIF_BUSY && Fee_GetJobResult() == MEMIF_JOB_PENDING);
    ++runtime_reports;
    return E_OK;
}

int main(int argc, char **argv)
{
    static const Det_ErrorHookType errors[] = {Development};
    static const Det_ErrorHookType runtime[] = {Runtime};
    static const Det_ConfigType det = {errors, 1u, runtime, 1u};
    assert(argc == 2);
    Det_Init(&det);
    assert(Fee_GetStatus() == MEMIF_UNINIT);
    if (strcmp(argv[1], "fee-uninit") == 0) {
        (void)Fee_GetJobResult();
    } else if (strcmp(argv[1], "nvm-uninit") == 0) {
        NvM_ReadAll();
    }
    Fee_Init(&fee_config);
    NvM_Init(NULL_PTR);
    if (strcmp(argv[1], "fee-id") == 0) {
        (void)Fee_InvalidateBlock(0u);
    } else if (strcmp(argv[1], "fee-offset") == 0) {
        (void)Fee_Read(1u, 5u, data, 1u);
    } else if (strcmp(argv[1], "fee-length") == 0) {
        (void)Fee_Read(1u, 4u, data, 2u);
    } else if (strcmp(argv[1], "fee-zero") == 0) {
        (void)Fee_Read(1u, 4u, data, 0u);
    } else if (strcmp(argv[1], "fee-null") == 0) {
        (void)Fee_Write(1u, NULL_PTR);
    } else if (strcmp(argv[1], "nvm-id") == 0) {
        (void)NvM_GetErrorStatus(0xFFFFu, &status);
    } else if (strcmp(argv[1], "nvm-null") == 0) {
        (void)NvM_GetErrorStatus(2u, NULL_PTR);
    } else if (strcmp(argv[1], "nvm-pending") == 0) {
        assert(NvM_ReadBlock(2u, NULL_PTR) == E_OK);
        (void)NvM_WriteBlock(2u, NULL_PTR);
    } else if (strcmp(argv[1], "fee-busy") == 0) {
        assert(Fee_Read(1u, 0u, data, 5u) == E_OK);
        assert(Fee_InvalidateBlock(1u) == E_NOT_OK);
        assert(runtime_reports == 1u);
        assert(Fee_GetStatus() == MEMIF_BUSY && Fee_GetJobResult() == MEMIF_JOB_PENDING);
        return 0;
    }
    return 1;
}
