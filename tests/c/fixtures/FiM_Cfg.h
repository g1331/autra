/** @file Unity function inhibition configuration. */
#ifndef FIM_CFG_H
#define FIM_CFG_H
#include "FiM_Types.h"
#include "Dem_Types.h"
#include "MemMap_Version.h"

/** Generated API switches and dimensions for the selected FiMConfigSet. */
#define FIM_DEV_ERROR_DETECT     STD_ON
#define FIM_AVAILABILITY_SUPPORT STD_ON
#define FIM_VERSION_INFO_API     STD_ON
#define FIM_EVENT_COUNT          2u
#define FIM_FID_COUNT            4u
#define FIM_LINK_COUNT           5u

typedef enum
{
    FIM_LAST_FAILED,
    FIM_NOT_TESTED,
    FIM_TESTED,
    FIM_TESTED_AND_FAILED
} FiM_MaskType;

typedef struct
{
    uint32       event;    /**< Index in FiM_Events. */
    uint32       function; /**< Index in FiM_Functions. */
    FiM_MaskType mask;     /**< Monitor predicate. */
} FiM_LinkType;

#define FIM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const boolean            FiM_Triggered;
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const Dem_EventIdType    FiM_Events[FIM_EVENT_COUNT];
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_FunctionIdType FiM_Functions[FIM_FID_COUNT];
extern FIM_CONFIG_DATA_PREBUILD_UNSPECIFIED const FiM_LinkType       FiM_Links[FIM_LINK_COUNT];
#define FIM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "FiM_MemMap.h"
#endif
