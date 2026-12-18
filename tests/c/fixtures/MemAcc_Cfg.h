/** @file Standalone MemAcc pre-compile switches for C unit tests and baremetal probes. */
#ifndef TEST_C_MEMACC_CFG_H
#define TEST_C_MEMACC_CFG_H

#include "Std_Types.h"

#ifndef MEMACC_DEV_ERROR_DETECT
#define MEMACC_DEV_ERROR_DETECT STD_ON /**< ECUC_MemAcc_00005: enable MemAcc DET reporting. */
#endif
#ifndef MEMACC_COMPARE_API
#define MEMACC_COMPARE_API STD_ON /**< ECUC_MemAcc_00006: enable MemAcc_Compare API. */
#endif
#ifndef MEMACC_VERSION_INFO_API
#define MEMACC_VERSION_INFO_API STD_OFF /**< Version info API disabled pending vendor ID. */
#endif
#ifndef MEMACC_MAX_ADDRESS_AREAS
#define MEMACC_MAX_ADDRESS_AREAS 4u /**< Static address area capacity for unit tests. */
#endif

#endif
