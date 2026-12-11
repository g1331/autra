/* Compile the generated ARTI expressions and run the sealed ISR application. */
#include "Ecu_Target.h"
#include "Ecu_TargetConfig.h"
#include "Os_Arti.h"
#include "Os_Backend.h"
#include "Arti_ExpressionProbe.h"
#include <stdio.h>

int Ecu_TargetTestFailStage(unsigned stage)
{
    (void)stage;
    return 0;
}

void Ecu_TargetTestRetire(unsigned stage) { (void)stage; }

void Ecu_TargetTestShutdown(StatusType reason)
{
    if (reason == E_OK) {
        arti_expression_probe();
        if (puts("SC1 ISR source control and protection verified") == EOF) {
            Os_HostExit(E_OS_STATE);
        }
        if (fflush(stdout) != 0) {
            Os_HostExit(E_OS_STATE);
        }
    }
}

int main(void)
{
    if (Ecu_TargetPrepare() == E_OK) {
        StartOS(OSDEFAULTAPPMODE);
    }
    return 2;
}
