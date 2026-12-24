/** @file Reference CAN network and NM wake route, included by Ecu_Target.c. */
#ifndef TEST_C_ECU_HOSTNETWORKPOLICY_H
#define TEST_C_ECU_HOSTNETWORKPOLICY_H

static const uint8               host_cansm_drivers[] = {0u};
static const Ecu_HostNetworkType host_networks[]      = {
    {.network = 0u, .driver = 0u, .can_if = 0u, .user = 0u, .nm = TRUE},
};

#if (ECU_CANNM_ENABLED == STD_ON)
static const Ecu_HostNmWakeType host_nm_wake[] = {
    {.id = 0x510u, .driver = 0u, .network = 0u},
};
#endif

#endif
