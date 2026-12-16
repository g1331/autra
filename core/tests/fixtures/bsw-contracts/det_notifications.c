/** @file Independent consumer of the selected Det tables and notification definitions. */
#include "Det.h"
#include "Det_Externals.h"
#include "Ecu_Target.h"
#include "Det_Platform.h"
#include "SchM_Det.h"
#include "tables.h"
#include <assert.h>
#include <stdlib.h>

static unsigned receipts;
static unsigned locked;
void SchM_Enter_Det_DET_STATE(void)
{
    assert(locked == 0u);
    locked = 1u;
}
void SchM_Exit_Det_DET_STATE(void)
{
    assert(locked == 1u);
    locked = 0u;
}
void Ecu_TargetReportTransportTimeout(void)
{
    assert(locked == 0u);
    ++receipts;
}
boolean Det_PlatformEnterDevelopmentReport(void) { return TRUE; }
void Det_PlatformHalt(void)
{
    assert(receipts == 4u);
    exit(EXIT_SUCCESS);
}

int main(void)
{
    assert(det_config.runtime_callout_count == 2u);
    assert(det_config.error_hook_count == 2u);
    assert(det_config.runtime_callouts[0] == Fleet_Zulu);
    assert(det_config.runtime_callouts[1] == Fleet_Alpha);
    assert(det_config.error_hooks[0] == Fleet_Dev);
    assert(det_config.error_hooks[1] == Fleet_Audit);
    Det_Init(&det_config);
    assert(Det_ReportRuntimeError(35u, 0u, 6u, 0xc0u) == E_OK);
    assert(receipts == 2u);
    (void)Det_ReportError(35u, 0u, 6u, 0xd0u);
    return EXIT_FAILURE;
}
