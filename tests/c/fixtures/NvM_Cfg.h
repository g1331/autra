/** @file Standalone NvM configuration declarations for unit and bare-metal builds. */
#ifndef TEST_C_NVM_CFG_H
#define TEST_C_NVM_CFG_H

#include "Std_Types.h"
#include "NvM.h"

#define NVM_DEV_ERROR_DETECT         STD_ON                 /**< ECUC_NvM_00495: NvMDevErrorDetect. */
#define NVM_VERSION_INFO_API         STD_OFF                /**< ECUC_NvM_00505: NvMVersionInfoApi. */
#define NVM_API_CONFIG_CLASS         NVM_API_CONFIG_CLASS_3 /**< ECUC_NvM_00491: NvMApiConfigClass. */
#define NVM_JOB_PRIORITIZATION       STD_ON                 /**< ECUC_NvM_00498: NvMJobPrioritization. */
#define NVM_SET_RAM_BLOCK_STATUS_API STD_ON                 /**< ECUC_NvM_00502: NvMSetRamBlockStatusApi. */
#define NVM_DEM_EVENT_REPORTING      STD_OFF                /**< Direct Dem.h binding disabled in unit fixtures. */
#define NVM_RESULT_CAPACITY          8u                     /**< Maximum block descriptors in test configs. */
#define NVM_BLOCK_COUNT              1u                     /**< Default pre-compile block count. */
#define NVM_SIZE_STANDARD_JOB_QUEUE  8u                     /**< ECUC_NvM_00504: Standard queue depth. */
#define NVM_SIZE_IMMEDIATE_JOB_QUEUE 4u                     /**< ECUC_NvM_00503: Immediate queue depth. */
#define NVM_DATASET_SELECTION_BITS   2u                     /**< ECUC_NvM_00494: Dataset shift bits. */

#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_ConfigType NvM_Config;
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType  NvM_Blocks[NVM_BLOCK_COUNT];
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 *const         NvM_TransferBuffer;
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"

#endif
