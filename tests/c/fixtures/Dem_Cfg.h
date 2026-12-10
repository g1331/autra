/** @file Standalone Dem configuration declarations for one reference instance. */
#ifndef TEST_C_DEM_CFG_H
#define TEST_C_DEM_CFG_H

#include "Dem.h"

#define DEM_EVENT_COUNT            1u    /**< Number of configured monitors. */
#define DEM_CYCLE_COUNT            1u    /**< Number of configured operation cycles. */
#define DEM_CONDITION_COUNT        1u    /**< Number of configured enable conditions. */
#define DEM_CONDITION_CAPACITY     1u    /**< Allocated condition slots. */
#define DEM_CONDITION_REF_CAPACITY 1u    /**< Allocated event-to-condition references. */
#define DEM_IMAGE_SIZE             2u    /**< Two persistent bytes per event. */
#define DEM_NVM_BLOCK_ID           1u    /**< Permanent NvM block reserved for Dem. */
#define DEM_CLIENT_ID              0u    /**< Configured Dcm client handle. */
#define DEM_STATUS_MASK            0xffu /**< Supported primary memory UDS status bits. */

/** Select the NvM write trigger for a diagnostic event. */
typedef enum {
    DEM_DURING_SHUTDOWN,              /**< Save the event on graceful ECU shutdown. */
    DEM_IMMEDIATE_AT_FIRST_OCCURRENCE /**< Queue a write at the first confirmed failure. */
} Dem_StoragePolicyType;

/** Generated monitor settings with resolved cycle and enable-condition indices. */
typedef struct {
    uint32 dtc;              /**< UDS identifier, zero if no DTC is exposed. */
    uint32 condition_offset; /**< Index of the first condition reference. */
    Dem_EventIdType id;      /**< Configured monitor handle. */
    uint16 cycle;            /**< Index into Dem_Cycles. */
    uint16 condition_count;  /**< All of these conditions must be fulfilled. */
    sint16 passed_threshold; /**< Negative counter threshold for PASSED. */
    sint16 failed_threshold; /**< Positive counter threshold for FAILED. */
    uint16 increment;        /**< PREFAILED step, or zero for monitor-internal qualification. */
    uint16 decrement;        /**< PREPASSED step, or zero for monitor-internal qualification. */
    uint8 confirmation;      /**< Failed operation cycles needed for confirmation. */
    Dem_StoragePolicyType policy; /**< When confirmed history becomes persistent. */
} Dem_EventConfigType;

/** Initial enable condition state and configured ID. */
typedef struct {
    uint8 id;        /**< Configured condition handle. */
    boolean initial; /**< TRUE the condition is fulfilled at startup. */
} Dem_ConditionConfigType;

#define DEM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventConfigType Dem_Events[DEM_EVENT_COUNT];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint8 Dem_Cycles[DEM_CYCLE_COUNT];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_ConditionConfigType
    Dem_Conditions[DEM_CONDITION_CAPACITY];
extern DEM_CONFIG_DATA_PREBUILD_UNSPECIFIED const uint16
    Dem_EventConditionRefs[DEM_CONDITION_REF_CAPACITY];
#define DEM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"
extern DEM_VAR_CLEARED uint8 Dem_NvRam[DEM_IMAGE_SIZE];
#define DEM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Dem_MemMap.h"

#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"
/**
 * Publish the completed NvM write using the selected ECU integration.
 * @return E_OK once the configured backend accepts the committed image.
 * Preconditions: NvM completed the write. No exclusive area held.
 * Context: Scheduled ECU task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_CommitNvStore(void);
#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

#endif
