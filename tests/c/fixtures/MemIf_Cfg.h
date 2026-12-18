/** @file Standalone MemIf pre-compile switches for C unit tests and baremetal probes. */
#ifndef TEST_C_MEMIF_CFG_H
#define TEST_C_MEMIF_CFG_H

#include "Std_Types.h"

#ifndef MEMIF_DEV_ERROR_DETECT
#define MEMIF_DEV_ERROR_DETECT STD_ON /**< ECUC_MemIf_00035: enable MemIf DET reporting. */
#endif
#ifndef MEMIF_VERSION_INFO_API
#define MEMIF_VERSION_INFO_API STD_OFF /**< ECUC_MemIf_00032: version info disabled. */
#endif
#ifndef MEMIF_NUMBER_OF_DEVICES
#define MEMIF_NUMBER_OF_DEVICES 1u /**< ECUC_MemIf_00033: default single Fee device. */
#endif

#endif
