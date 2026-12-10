/** @file Policy row types used by the ECU target and its host configuration. */
#ifndef ECU_HOST_POLICY_TYPES_H
#define ECU_HOST_POLICY_TYPES_H

/* === Includes =========================================================== */
#include "Can_GeneralTypes.h"
#include "Ecu_ProfileConfig.h"
#include <stdint.h>
#if (ECU_CANSM_ENABLED == STD_ON)
#include "ComM.h"
#endif

/* === Private Types ====================================================== */
/** One route used to admit native CAN traffic. */
typedef struct {
    Can_IdType id;    /**< Encoded configured identifier. */
    uint8 channel;    /**< Driver controller for this endpoint. */
    uint8 length;     /**< Configured payload length. */
    boolean receive;  /**< TRUE for an admissible Rx endpoint. */
    boolean dual;     /**< TRUE for Classical and FD with the same format. */
    boolean variable; /**< TRUE for a variable-length CanTp FD endpoint. */
} Ecu_HostFramePolicyType;

#if (ECU_CANSM_ENABLED == STD_ON)
/** One binding between a native CAN controller and its ComM network. */
typedef struct {
    NetworkHandleType network; /**< ComM channel. */
    uint8_t driver;            /**< CAN controller used by native commands. */
    uint8_t can_if;            /**< Abstract CanIf controller for status. */
    ComM_UserHandleType user;  /**< Dedicated single-channel user, or COMM_NOT_USED_USER_ID. */
    boolean nm;                /**< TRUE when Nm owns the network. */
} Ecu_HostNetworkType;
#if (ECU_CANNM_ENABLED == STD_ON)
/** One received NM frame that can wake a network. */
typedef struct {
    uint32_t id;               /**< Encoded NM receive CAN identifier. */
    uint8_t driver;            /**< Native driver controller owning the route. */
    NetworkHandleType network; /**< Associated ComM network. */
} Ecu_HostNmWakeType;
#endif
#endif

#endif
