/** @file Linked Nm configuration for standalone consumers. */
#ifndef TEST_C_NM_CFG_H
#define TEST_C_NM_CFG_H
#define NM_CHANNEL_CAPACITY 3u
#include "Nm.h"
#ifndef NM_DEV_ERROR_DETECT
#define NM_DEV_ERROR_DETECT STD_ON
#endif
extern const Nm_ConfigType Nm_Config;
#endif
