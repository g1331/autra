/* Starts the same generated ECU under each supported application mode. */
#include "Ecu_Target.h"
#include "Os_Host.h"
#include <stdio.h>
#include <string.h>

int Ecu_TargetTestFailStage(unsigned stage)
{
    (void)stage;
    return 0;
}

void Ecu_TargetTestRetire(unsigned stage) { (void)stage; }

void Ecu_TargetTestShutdown(StatusType reason)
{
    if (reason == E_OK && (puts("sc1_tasks: scheduler and resources verified") == EOF)) {
        Os_HostExit(E_OS_STATE);
    }
    if (fflush(stdout) != 0) {
        Os_HostExit(E_OS_STATE);
    }
}

int main(int argc, char **argv)
{
    if (argc != 2 || Ecu_TargetPrepare() != E_OK) {
        return 1;
    }
    const AppModeType mode =
        strcmp(argv[1], "default") == 0 ? OSDEFAULTAPPMODE : OS_APP_MODE_Service;
    StartOS(mode);
    return 2;
}
