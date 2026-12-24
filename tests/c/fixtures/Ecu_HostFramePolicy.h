/** @file Reference diagnostic receive route, included by Ecu_Target.c. */
#ifndef TEST_C_ECU_HOSTFRAMEPOLICY_H
#define TEST_C_ECU_HOSTFRAMEPOLICY_H

static const Ecu_HostFramePolicyType frame_policies[] = {
    {.id       = ECU_TARGET_DIAGNOSTIC_RX_CAN_ID,
     .channel  = 0u,
     .length   = ECU_MAX_PDU_PAYLOAD,
     .receive  = TRUE,
     .dual     = FALSE,
     .variable = FALSE},
};

#endif
