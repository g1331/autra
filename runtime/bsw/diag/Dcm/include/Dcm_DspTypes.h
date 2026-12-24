/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dcm_DspTypes.h
 *  @module    Dcm  (BSW / Diagnostic)
 *  @brief     Dcm pre-compile DSP configuration tables and synchronous RTE
 *             adapters.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DCM_DSPTYPES_H
#define DCM_DSPTYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dcm_Version.h"
#include "Rte_Dcm_Type.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DCM_AR_RELEASE_MAJOR_VERSION) || !defined(DCM_AR_RELEASE_MINOR_VERSION)
#error "Dcm_DspTypes.h -> Rte_Dcm_Type.h: missing AUTOSAR release"
#elif (DCM_AR_RELEASE_MAJOR_VERSION != 4U) || (DCM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm_DspTypes.h -> Rte_Dcm_Type.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Access masks use the configured UDS session number and AUTOSAR security level as bit positions.
 * Zero permits every session or security level, respectively.
 */
typedef struct
{
    uint8  sessions; /**< Accepted session bits. */
    uint64 security; /**< Accepted security level bits. */
} Dcm_AccessType;

/** R24-11 SWS_Dcm_00988. Never persist the native padding of this structure. */
typedef struct
{
    uint16  ConnectionId;         /**< Configured Dsl connection. */
    uint16  TesterAddress;        /**< Configured tester source address. */
    uint8   Sid;                  /**< Original service. */
    uint8   SubFncId;             /**< Original subfunction without suppression bit. */
    boolean ReprogrammingRequest; /**< Jump to bootloader. */
    boolean ApplUpdated;          /**< Application was updated. */
    boolean ResponseRequired;     /**< Final response is still outstanding. */
} Dcm_ProgConditionsType;
/** Startup result from the integrator. */
typedef uint8 Dcm_EcuStartModeType;
#define DCM_COLD_START 0u /**< No retained request. */
#define DCM_WARM_START 1u /**< Retained request available. */
/** SWS_Dcm_00981 communication mode, 0 through 11. */
typedef uint8 Dcm_CommunicationModeType;

/** Subservice permissions are independent of the parent SID. */
typedef struct
{
    uint8          sid;    /**< Parent service. */
    uint8          sub;    /**< Subservice identifier. */
    Dcm_AccessType access; /**< Independent subservice access. */
} Dcm_SubAccessType;

/** Single validated connection and its application and NM groups. */
typedef struct
{
    const Dcm_SubAccessType *rules;            /**< Selected subservices. */
    uint16                   count;            /**< Number of rules. */
    uint8                    boot;             /**< OEM or supplier prepare mode, zero if absent. */
    uint8                    after;            /**< Bits for hard, programming and soft responses after restart. */
    uint16                   connection;       /**< Dsl connection ID. */
    uint16                   tester;           /**< Tester address. */
    uint16                   subnets;          /**< All, specific and receiving-network selectors. */
    Std_ReturnType (*switch_mode)(uint8 mode); /**< Immediate SchM network switch. */
    void (*notify)(uint8 Network, Dcm_CommunicationModeType RequestedMode); /**< BswM input. */
    Std_ReturnType (*reset)(uint8 mode);                                    /**< DcmEcuReset publisher. */
    Std_ReturnType (*store)(
        Dcm_OpStatusType              OpStatus,
        const Dcm_ProgConditionsType *ProgConditions);                    /**< Synchronous retained record commit. */
    Dcm_EcuStartModeType (*load)(Dcm_ProgConditionsType *ProgConditions); /**< Non-consuming startup query. */
} Dcm_ControlConfigType;

/** One enabled DSD row for an extended service; subfunction bits exclude SPRMIB. */
typedef struct
{
    uint8          sid;          /**< Diagnostic service identifier. */
    Dcm_AccessType access;       /**< Session and security gates. */
    uint64         subfunctions; /**< Fixed subfunctions for 0x19, 0x31 and 0x85; 0 for other services. */
} Dcm_ServiceConfigType;

/** Write the configured bytes; the adapter may return an NRC on failure. */
typedef Std_ReturnType (*Dcm_WriteDidType)(const uint8 *data, Dcm_NegativeResponseCodeType *error);

/** Supply the configured seed bytes synchronously with OpStatus DCM_INITIAL. */
typedef Std_ReturnType (*Dcm_GetSeedType)(Dcm_OpStatusType status, uint8 *seed, Dcm_NegativeResponseCodeType *error);

/** Validate the configured key bytes against the outstanding seed. */
typedef Std_ReturnType (
    *Dcm_CompareKeyType)(const uint8 *key, Dcm_OpStatusType status, Dcm_NegativeResponseCodeType *error);

/** Execute one routine operation using its configured records. */
typedef Std_ReturnType (
    *Dcm_RoutineOperationType)(const uint8 *request, uint8 *response, Dcm_NegativeResponseCodeType *error);

/** Fixed-length ReadData adapter; the caller provides the configured output size. */
typedef Std_ReturnType (*Dcm_ReadDidType)(uint8 *data);

/** Fixed-length readable DID and its DataServices adapter. */
typedef struct
{
    uint16          id;     /**< Data identifier encoded by the service. */
    uint16          length; /**< Number of bytes returned by ReadData. */
    Dcm_ReadDidType read;   /**< Bound RTE ReadData adapter. */
} Dcm_ReadDidConfigType;

/** Fixed-length writable DID and its DataServices adapter. */
typedef struct
{
    uint16           id;     /**< Identifier encoded by the service. */
    uint16           length; /**< Number of writable data bytes. */
    Dcm_AccessType   access; /**< Session and security gates. */
    Dcm_WriteDidType write;  /**< Bound RTE WriteData adapter. */
} Dcm_WriteDidConfigType;

/** DcmDspSecurityRow; level N maps to RequestSeed 2*N-1 and SendKey 2*N. */
typedef struct
{
    Dcm_SecLevelType   level;          /**< Level that successful CompareKey activates. */
    uint16             seed_length;    /**< Number of bytes returned by GetSeed. */
    uint16             key_length;     /**< Number of bytes accepted by CompareKey. */
    uint8              max_attempts;   /**< Invalid key threshold that starts the delay. */
    uint32             delay_ticks;    /**< Delay in Dcm_MainFunction periods. */
    boolean            reset_attempts; /**< Clear the failed key counter when the delay expires. */
    Dcm_GetSeedType    seed;           /**< Bound RTE GetSeed adapter. */
    Dcm_CompareKeyType compare;        /**< Bound RTE CompareKey adapter. */
} Dcm_SecurityConfigType;

/** Fixed request/response size for a supported RoutineServices operation. */
typedef struct
{
    uint16                   request_length;  /**< Required input bytes after the routine ID. */
    uint16                   response_length; /**< Output bytes after the routine ID. */
    Dcm_AccessType           access;          /**< Session and security gates. */
    Dcm_RoutineOperationType invoke;          /**< NULL for an unsupported operation. */
} Dcm_RoutineActionType;

/** Routine and its Start, Stop and RequestResults actions, in subfunction order. */
typedef struct
{
    uint16                id;         /**< Identifier encoded by the service. */
    Dcm_RoutineActionType actions[3]; /**< Start, Stop and RequestResults, respectively. */
} Dcm_RoutineConfigType;

/** Immutable optional static DSP tables. A zero count allows a NULL table. */
typedef struct
{
    const Dcm_ServiceConfigType  *services;       /**< Enabled extension service rows. */
    uint16                        service_count;  /**< Number of extension service rows. */
    const Dcm_ReadDidConfigType  *reads;          /**< Readable data identifiers when using a read table. */
    uint16                        read_count;     /**< Size of the read table. Zero selects the legacy read adapter. */
    const Dcm_WriteDidConfigType *writes;         /**< Writable data identifier rows. */
    uint16                        write_count;    /**< Number of writable data identifiers. */
    const Dcm_SecurityConfigType *security;       /**< Configured seed/key rows. */
    uint16                        security_count; /**< Number of seed/key rows. */
    const Dcm_RoutineConfigType  *routines;       /**< Configured routine rows. */
    uint16                        routine_count;  /**< Number of routine rows. */
    uint8                         dem_client;     /**< Client shared by configured DTC services. */
    uint32                        p2_star_ticks;  /**< Positive P2* interval in Dcm_MainFunction periods. */
    const Dcm_ControlConfigType  *control;        /**< Optional 0x28 and restart integration. */
} Dcm_UdsConfigType;

#endif
